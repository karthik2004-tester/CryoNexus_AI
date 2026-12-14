import asyncio
import hashlib
import hmac
import json
import math
import os
import re
import secrets
import tempfile
from pathlib import Path
from types import SimpleNamespace

import httpx
from datetime import datetime, timedelta, timezone

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select, update, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import engine
from app.recovery_engine import analyze_recovery
from app.depot_optimizer import optimize_recovery_depot
from app.voice_transcription import (
    InvalidAudioError,
    SUPPORTED_LANGUAGES,
    TranscriptionModelUnavailable,
    transcribe_audio,
)
from app.ai_engine import (
    generate_response,
    extract_emergency_details,
)
from app.models import (
    Base,
    BroadcastAlert,
    Depot,
    Incident,
    FleetPolicy,
    Shipment,
    BatteryReading,
    TelemetryReading,
    User,
    UserSession,
    RecoveryApproval,
    DecisionHistory,
)
from app.schemas import (
    AccountLogin,
    AccountResponse,
    AccountSignup,
    AccountStatusUpdate,
    BatteryReadingCreate,
    BatteryReadingResponse,
    BroadcastAlertCreate,
    BroadcastAlertResponse,
    DecisionHistoryCreate,
    DecisionHistoryResponse,
    DepotResponse,
    DetourValidationRequest,
    DetourValidationResponse,
    FleetPolicyResponse,
    FleetPolicyUpdate,
    IncidentCreate,
    IncidentResponse,
    LoginResponse,
    ShipmentCreate,
    ShipmentResponse,
    ShipmentAssignmentUpdate,
    ShipmentLocationUpdate,
    ShipmentOperationalUpdate,
    TelemetryReadingCreate,
    TelemetryReadingResponse,
    RecoveryAnalysisRequest,
    RecoveryAnalysisResponse,
    RecoveryApprovalCreate,
    RecoveryApprovalResponse,
    AIChatRequest,
    AIChatResponse,
    VoiceTranscriptionResponse,
    RouteRecalculationRequest,
    RouteRecalculationResponse,
)

app = FastAPI(
    title="CryoNexus AI API",
    description="Backend API for the CryoNexus project",
    version="0.1.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:5181",
    ],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def create_tables():
    # Creates tables that do not already exist, including the new users table.
    Base.metadata.create_all(bind=engine)


def get_db():
    with Session(engine) as session:
        yield session


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    iterations = 310_000
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt,
        iterations,
    )
    return f"pbkdf2_sha256${iterations}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        algorithm, iterations_text, salt_text, expected_digest = stored_hash.split("$")
        if algorithm != "pbkdf2_sha256":
            return False

        actual_digest = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            bytes.fromhex(salt_text),
            int(iterations_text),
        ).hex()
        return hmac.compare_digest(actual_digest, expected_digest)
    except (ValueError, TypeError):
        return False

bearer_scheme = HTTPBearer(auto_error=False)

def get_current_session(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
):
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=401,
            detail="Sign in is required.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    token_hash = hashlib.sha256(
        credentials.credentials.encode("utf-8")
    ).hexdigest()

    now = datetime.now(timezone.utc)
    session = db.scalar(
        select(UserSession).where(
            UserSession.token_hash == token_hash,
            UserSession.revoked_at.is_(None),
            UserSession.expires_at > now,
        )
    )

    if session is None:
        raise HTTPException(
            status_code=401,
            detail="Your login has expired. Please sign in again.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    return session


def get_current_user(
    login_session: UserSession = Depends(get_current_session),
    db: Session = Depends(get_db),
):
    
    user = db.get(User, login_session.user_id)
    if user is None:
        raise HTTPException(status_code=401, detail="Account not found.")
    if user.status != "Active":
        raise HTTPException(
            status_code=403,
            detail="This account is suspended.",
        )
    return user


def get_admin_user(
    current_user: User = Depends(get_current_user),
):
    if current_user.account_type != "admin":
        raise HTTPException(
            status_code=403,
            detail="Administrator access is required.",
        )
    return current_user

def verify_shipment_access(shipment: Shipment, current_user: User):
    if (
        current_user.account_type != "admin"
        and shipment.assigned_operator_id != current_user.id
    ):
        raise HTTPException(
            status_code=403,
            detail="You are not assigned to this shipment.",
        )


@app.get("/shipments/{shipment_code}/eta")
async def calculate_shipment_eta(
    shipment_code: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    shipment = db.scalar(
        select(Shipment).where(
            Shipment.shipment_code == shipment_code
        )
    )

    if shipment is None:
        raise HTTPException(
            status_code=404,
            detail="Shipment not found.",
        )

    verify_shipment_access(shipment, current_user)

    if not shipment.origin_location or not shipment.destination_location:
        raise HTTPException(
            status_code=400,
            detail="Shipment origin or destination is missing.",
        )

    origin = ", ".join(
        value for value in [
            shipment.origin_location,
            shipment.origin_taluk,
            shipment.origin_district,
            "Karnataka",
            "India",
        ] if value
    )

    destination = ", ".join(
        value for value in [
            shipment.destination_location,
            shipment.destination_taluk,
            shipment.destination_district,
            "Karnataka",
            "India",
        ] if value
    )

    headers = {
        "User-Agent": "CryoNexusAI/1.0 (shipment ETA calculation)"
    }

    try:
        async with httpx.AsyncClient(
            timeout=20.0,
            headers=headers,
        ) as client:

            async def geocode(location, taluk, district):
                search_locations = [
                    location,
                    f"{taluk}, {district}, Karnataka, India",
                    f"{district}, Karnataka, India",
                ]

                for search_location in search_locations:
                    if not search_location or "None" in search_location:
                        continue

                    response = await client.get(
                        "https://nominatim.openstreetmap.org/search",
                        params={
                            "q": search_location,
                            "format": "jsonv2",
                            "limit": 1,
                        },
                    )

                    response.raise_for_status()
                    results = response.json()

                    if results:
                        return (
                            float(results[0]["lon"]),
                            float(results[0]["lat"]),
                        )

                    await asyncio.sleep(1)

                return None

            origin_coordinates = await geocode(
                origin,
                shipment.origin_taluk,
                shipment.origin_district,
            )

            await asyncio.sleep(1)

            destination_coordinates = await geocode(
                destination,
                shipment.destination_taluk,
                shipment.destination_district,
            )

            if not origin_coordinates or not destination_coordinates:
                raise HTTPException(
                    status_code=404,
                    detail="Could not find coordinates for the shipment locations.",
                )

            route_response = await client.get(
                f"https://router.project-osrm.org/route/v1/driving/"
                f"{origin_coordinates[0]},{origin_coordinates[1]};"
                f"{destination_coordinates[0]},{destination_coordinates[1]}",
                params={
                    "overview": "false",
                    "steps": "false",
                },
            )

            route_response.raise_for_status()
            route_data = route_response.json()

            if route_data.get("code") != "Ok" or not route_data.get("routes"):
                raise HTTPException(
                    status_code=404,
                    detail="No road route could be calculated.",
                )

            route = route_data["routes"][0]

            distance_km = round(route["distance"] / 1000, 2)
            duration_minutes = round(route["duration"] / 60)

            hours = duration_minutes // 60
            minutes = duration_minutes % 60

            eta_label = (
                f"{hours} hr {minutes} min"
                if hours > 0
                else f"{minutes} min"
            )

            return {
                "shipment_code": shipment.shipment_code,
                "origin": origin,
                "destination": destination,
                "distance_km": distance_km,
                "duration_minutes": duration_minutes,
                "eta": eta_label,
                "traffic_included": False,
                "route_provider": "OpenStreetMap / OSRM",
            }

    except httpx.HTTPError:
        raise HTTPException(
            status_code=503,
            detail="The external route service is temporarily unavailable.",
        )


@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "service": "CryoNexus AI API",
    }


VOICE_AUDIO_SUFFIXES = {
    "audio/aac": ".aac",
    "audio/flac": ".flac",
    "audio/mp4": ".mp4",
    "audio/mpeg": ".mp3",
    "audio/ogg": ".ogg",
    "audio/wav": ".wav",
    "audio/webm": ".webm",
    "audio/x-wav": ".wav",
}
MAX_VOICE_UPLOAD_BYTES = 25 * 1024 * 1024


@app.post(
    "/voice/transcribe",
    response_model=VoiceTranscriptionResponse,
)
async def transcribe_voice(
    request: Request,
    language: str = "auto",
    current_user: User = Depends(get_current_user),
):
    media_type = (
        request.headers.get("content-type", "")
        .split(";", maxsplit=1)[0]
        .strip()
        .lower()
    )
    suffix = VOICE_AUDIO_SUFFIXES.get(media_type)

    if suffix is None:
        raise HTTPException(
            status_code=415,
            detail="Unsupported audio format.",
        )

    if language != "auto" and language not in SUPPORTED_LANGUAGES:
        raise HTTPException(
            status_code=422,
            detail="Unsupported transcription language.",
        )

    audio_path = None

    try:
        with tempfile.NamedTemporaryFile(
            mode="wb",
            prefix="cryonexus-voice-",
            suffix=suffix,
            delete=False,
        ) as audio_file:
            audio_path = Path(audio_file.name)
            audio_size = 0

            async for chunk in request.stream():
                audio_size += len(chunk)
                if audio_size > MAX_VOICE_UPLOAD_BYTES:
                    raise HTTPException(
                        status_code=413,
                        detail="Audio exceeds the 25 MB upload limit.",
                    )
                audio_file.write(chunk)

        if audio_size == 0:
            raise HTTPException(
                status_code=400,
                detail="Audio upload is empty.",
            )

        try:
            transcription = await asyncio.to_thread(
                transcribe_audio,
                audio_path,
                None if language == "auto" else language,
            )
        except InvalidAudioError as exc:
            raise HTTPException(
                status_code=422,
                detail=str(exc),
            ) from exc
        except TranscriptionModelUnavailable as exc:
            raise HTTPException(
                status_code=503,
                detail="The local speech transcription model is unavailable.",
            ) from exc

        if not transcription["text"]:
            raise HTTPException(
                status_code=422,
                detail="No speech was detected in the audio.",
            )

        return transcription

    finally:
        if audio_path is not None:
            try:
                audio_path.unlink()
            except FileNotFoundError:
                pass


def kannada_vaccine_temperature_fallback(message):
    text = message.lower()
    
    # Karnataka districts: temperature-rise guidance
    karnataka_districts = [
        "ಬಾಗಲಕೋಟೆ", "ಬಳ್ಳಾರಿ", "ಬೆಳಗಾವಿ", "ಬೆಂಗಳೂರು ಗ್ರಾಮಾಂತರ",
        "ಬೆಂಗಳೂರು ನಗರ", "ಬೆಂಗಳೂರು", "ಬೀದರ್", "ಚಾಮರಾಜನಗರ",
        "ಚಿಕ್ಕಬಳ್ಳಾಪುರ", "ಚಿಕ್ಕಮಗಳೂರು", "ಚಿತ್ರದುರ್ಗ", "ದಕ್ಷಿಣ ಕನ್ನಡ",
        "ದಾವಣಗೆರೆ", "ಧಾರವಾಡ", "ಗದಗ", "ಹಾಸನ", "ಹಾವೇರಿ",
        "ಕಲಬುರಗಿ", "ಕೊಡಗು", "ಕೋಲಾರ", "ಕೊಪ್ಪಳ", "ಮಂಡ್ಯ",
        "ಮೈಸೂರು", "ರಾಯಚೂರು", "ರಾಮನಗರ", "ಶಿವಮೊಗ್ಗ", "ತುಮಕೂರು",
        "ಉಡುಪಿ", "ಉತ್ತರ ಕನ್ನಡ", "ವಿಜಯಪುರ", "ಯಾದಗಿರಿ", "ವಿಜಯನಗರ"
    ]

    mentions_karnataka_district = any(
        district in text for district in karnataka_districts
    )

    if (
        "ತಾಪಮಾನ" in text
        and ("4" in text or "ನಾಲ್ಕು" in text)
        and any(word in text for word in ("ಹೆಚ್ಚ", "ಏರ"))
        and mentions_karnataka_district
    ):
        return (
            "ಕರ್ನಾಟಕದ ಜಿಲ್ಲೆಗಳ ನಡುವೆ ಲಸಿಕೆಗಳನ್ನು ಸಾಗಿಸುವಾಗ, "
            "ಅಗತ್ಯ ತಾಪಮಾನ 4°C ಆಗಿದ್ದರೆ ತಾಪಮಾನ ಹೆಚ್ಚಾದ ಸಂದರ್ಭದಲ್ಲಿ ಈ ಕ್ರಮಗಳನ್ನು ಕೈಗೊಳ್ಳಬೇಕು:\n\n"
            "1. ತಾಪಮಾನವನ್ನು ತಕ್ಷಣ ಮತ್ತೊಮ್ಮೆ ಪರಿಶೀಲಿಸಿ ಮತ್ತು ದಾಖಲಾದ ಓದು ಸರಿಯಾಗಿದೆಯೇ ದೃಢಪಡಿಸಿ.\n"
            "2. ವಾಹನದ ಶೀತಲೀಕರಣ ವ್ಯವಸ್ಥೆ, ಬಾಗಿಲುಗಳು ಮತ್ತು ಸೀಲುಗಳನ್ನು ಪರಿಶೀಲಿಸಿ.\n"
            "3. ಪ್ರಯಾಣದ ಸಮಯದಲ್ಲಿ ತಾಪಮಾನವನ್ನು ನಿಯಮಿತವಾಗಿ ಗಮನಿಸಿ ಮತ್ತು ಎಲ್ಲಾ ಓದುಗಳನ್ನು ದಾಖಲಿಸಿ.\n"
            "4. ತಕ್ಷಣ ಸಾರಿಗೆ ಮೇಲ್ವಿಚಾರಕರಿಗೆ ಅಥವಾ ಶೀತ ಸರಪಳಿ ಜವಾಬ್ದಾರರಿಗೆ ಮಾಹಿತಿ ನೀಡಿ.\n"
            "5. ಅನುಮತಿತ ತಾಪಮಾನ ಮಿತಿಯನ್ನು ಮೀರಿದ್ದರೆ ಗುಣಮಟ್ಟಾಧಿಕಾರಿಯ ಸೂಚನೆ ಪಡೆಯಿರಿ.\n"
            "6. ಅಗತ್ಯವಿದ್ದರೆ ಅನುಮೋದಿತ ಪರ್ಯಾಯ ಶೀತ ಸಂಗ್ರಹಣೆಗೆ ಲಸಿಕೆಗಳನ್ನು ವರ್ಗಾಯಿಸಿ.\n\n"
            "ಗಮನಿಸಿ: ತಾಪಮಾನ ಹೆಚ್ಚಾಗಿದೆ ಎಂಬ ಕಾರಣಕ್ಕೆ ಮಾತ್ರ ಲಸಿಕೆ ಹಾಳಾಗಿದೆ ಎಂದು ನಿರ್ಧರಿಸಬೇಡಿ. "
            "ನಿರ್ದಿಷ್ಟ ಲಸಿಕೆಯ ಲೇಬಲ್ ಮತ್ತು ಅನುಮೋದಿತ SOP ಅನುಸರಿಸಿ. "
            "ಗುಣಮಟ್ಟಾಧಿಕಾರಿಯ ಅನುಮತಿ ಸಿಗುವವರೆಗೆ ಸಂಶಯಾಸ್ಪದ ಲಸಿಕೆಗಳನ್ನು ವಿತರಿಸಬೇಡಿ."
        )

    # 2. Refrigeration failure
    if (
        any(word in text for word in ("ಶೀತಲೀಕರಣ", "ಕೂಲಿಂಗ್", "ರೆಫ್ರಿಜರೇಶನ್"))
        and any(word in text for word in ("ಕೆಲಸ", "ನಿಂತ", "ದೋಷ"))
    ):
        return (
            "ವಾಹನದ ಶೀತಲೀಕರಣ ವ್ಯವಸ್ಥೆ ಕೆಲಸ ಮಾಡದಿದ್ದರೆ:\n\n"
            "1. ತಾಪಮಾನವನ್ನು ತಕ್ಷಣ ಪರಿಶೀಲಿಸಿ.\n"
            "2. ಬಾಗಿಲುಗಳನ್ನು ಮುಚ್ಚಿ ಇರಿಸಿ.\n"
            "3. ಶೀತಲೀಕರಣ ವ್ಯವಸ್ಥೆಯ ದೋಷವನ್ನು ಪರಿಶೀಲಿಸಿ.\n"
            "4. ಮೇಲ್ವಿಚಾರಕರಿಗೆ ತಕ್ಷಣ ಮಾಹಿತಿ ನೀಡಿ.\n"
            "5. ಅಗತ್ಯವಿದ್ದರೆ ಅನುಮೋದಿತ ಪರ್ಯಾಯ ಶೀತ ಸಂಗ್ರಹಣೆಗೆ ಸರಕುಗಳನ್ನು ವರ್ಗಾಯಿಸಿ.\n"
            "6. ಎಲ್ಲಾ ತಾಪಮಾನ ಓದುಗಳು ಮತ್ತು ಕ್ರಮಗಳನ್ನು ದಾಖಲಿಸಿ."
        )

    # 3. Vehicle breakdown
    if (
        any(word in text for word in ("ವಾಹನ", "ಟ್ರಕ್"))
        and any(word in text for word in ("ಕೆಟ್ಟು", "ಕೆಟ್ಟರೆ", "ನಿಂತರೆ", "ಚಲಿಸುತ್ತಿಲ್ಲ"))
    ):
        return (
            "ವಾಹನ ಕೆಟ್ಟು ನಿಂತರೆ ಚಾಲಕರು ಈ ಕ್ರಮಗಳನ್ನು ಕೈಗೊಳ್ಳಬೇಕು:\n\n"
            "1. ವಾಹನವನ್ನು ಸುರಕ್ಷಿತ ಸ್ಥಳದಲ್ಲಿ ನಿಲ್ಲಿಸಿ.\n"
            "2. ಶೀತಲೀಕರಣ ವ್ಯವಸ್ಥೆ ಕಾರ್ಯನಿರ್ವಹಿಸುತ್ತಿದೆಯೇ ಪರಿಶೀಲಿಸಿ.\n"
            "3. ತಾಪಮಾನವನ್ನು ದಾಖಲಿಸಿ.\n"
            "4. ತಕ್ಷಣ ಸಾರಿಗೆ ಮೇಲ್ವಿಚಾರಕರಿಗೆ ಮಾಹಿತಿ ನೀಡಿ.\n"
            "5. ಅಗತ್ಯವಿದ್ದರೆ ಅನುಮೋದಿತ ಪರ್ಯಾಯ ವಾಹನಕ್ಕೆ ಸರಕುಗಳನ್ನು ವರ್ಗಾಯಿಸಿ.\n"
            "6. ಸರಕುಗಳ ಸುರಕ್ಷತೆಯನ್ನು ದೃಢಪಡಿಸುವವರೆಗೆ ವಿತರಣೆಯನ್ನು ಮುಂದುವರಿಸಬೇಡಿ."
        )

    # 4. Low battery
    if (
        "ಬ್ಯಾಟರಿ" in text
        and any(word in text for word in ("ಕಡಿಮೆ", "ಇಳಿದ", "20%", "ಮಟ್ಟ"))
    ):
        return (
            "ವಾಹನದ ಬ್ಯಾಟರಿ ಮಟ್ಟ ಕಡಿಮೆಯಾದರೆ:\n\n"
            "1. ಬ್ಯಾಟರಿ ಮಟ್ಟವನ್ನು ಮತ್ತೊಮ್ಮೆ ಪರಿಶೀಲಿಸಿ.\n"
            "2. ಶೀತಲೀಕರಣ ವ್ಯವಸ್ಥೆಗೆ ವಿದ್ಯುತ್ ಪೂರೈಕೆ ಸರಿಯಾಗಿದೆಯೇ ನೋಡಿ.\n"
            "3. ತಕ್ಷಣ ಮೇಲ್ವಿಚಾರಕರಿಗೆ ಮಾಹಿತಿ ನೀಡಿ.\n"
            "4. ಅಗತ್ಯವಿದ್ದರೆ ಸುರಕ್ಷಿತ ಸ್ಥಳದಲ್ಲಿ ನಿಲ್ಲಿಸಿ ತಾಂತ್ರಿಕ ಸಹಾಯ ಪಡೆಯಿರಿ.\n"
            "5. ತಾಪಮಾನ ಮತ್ತು ಬ್ಯಾಟರಿ ಓದುಗಳನ್ನು ದಾಖಲಿಸಿ."
        )

    # 5. Road blockage or delay
    if (
        any(word in text for word in ("ರಸ್ತೆ", "ಮಾರ್ಗ"))
        and any(word in text for word in ("ತಡೆ", "ಅಡಚಣೆ", "ಮುಚ್ಚಿ", "ಭೂಕುಸಿತ"))
    ):
        return (
            "ರಸ್ತೆಯಲ್ಲಿ ಅಡಚಣೆ ಉಂಟಾದರೆ:\n\n"
            "1. ಚಾಲಕರು ಸುರಕ್ಷಿತ ಸ್ಥಳದಲ್ಲಿ ವಾಹನವನ್ನು ನಿಲ್ಲಿಸಬೇಕು.\n"
            "2. ಸಾರಿಗೆ ಮೇಲ್ವಿಚಾರಕರಿಗೆ ಮಾಹಿತಿ ನೀಡಬೇಕು.\n"
            "3. ಪರ್ಯಾಯ ಮಾರ್ಗವನ್ನು ಪರಿಶೀಲಿಸಬೇಕು.\n"
            "4. ಹೆಚ್ಚುವರಿ ವಿಳಂಬದ ಸಮಯವನ್ನು ದಾಖಲಿಸಬೇಕು.\n"
            "5. ಪ್ರಯಾಣದ ಸಮಯದಲ್ಲಿ ಸರಕುಗಳ ತಾಪಮಾನವನ್ನು ನಿರಂತರವಾಗಿ ಪರಿಶೀಲಿಸಬೇಕು."
        )

    # 6. Emergency cold hub
    if any(word in text for word in ("ಕೋಲ್ಡ್ ಹಬ್", "ಶೀತ ಸಂಗ್ರಹ", "ತುರ್ತು ಕೇಂದ್ರ", "ಶೀತ ಕೇಂದ್ರ")):
        return (
            "ತುರ್ತು ಶೀತ ಸಂಗ್ರಹ ಕೇಂದ್ರವನ್ನು ಬಳಸುವಾಗ:\n\n"
            "1. ಕೇಂದ್ರದ ಸಂಗ್ರಹಣಾ ತಾಪಮಾನ ಅನುಮೋದಿತ ಮಿತಿಯಲ್ಲಿದೆಯೇ ಪರಿಶೀಲಿಸಿ.\n"
            "2. ಸರಕುಗಳನ್ನು ಸುರಕ್ಷಿತವಾಗಿ ವರ್ಗಾಯಿಸಿ.\n"
            "3. ವರ್ಗಾವಣೆಯ ಸಮಯ ಮತ್ತು ತಾಪಮಾನವನ್ನು ದಾಖಲಿಸಿ.\n"
            "4. ಮೇಲ್ವಿಚಾರಕರಿಂದ ಅನುಮೋದನೆ ಪಡೆಯಿರಿ.\n"
            "5. ಸರಕುಗಳ ಸುರಕ್ಷತೆ ದೃಢಪಟ್ಟ ನಂತರ ಮುಂದಿನ ಸಾಗಣೆಯನ್ನು ಯೋಜಿಸಿ."
        )

    # 7. General vaccine handling
    if (
        "ಲಸಿಕೆ" in text
        and any(word in text for word in ("ಸಂಗ್ರಹ", "ನಿರ್ವಹಣೆ", "ಸಾಗಣೆ", "ಹಾಳಾಗ", "ಪರಿಶೀಲ"))
    ):
        return (
            "ಲಸಿಕೆಗಳ ಸುರಕ್ಷಿತ ನಿರ್ವಹಣೆಗೆ:\n\n"
            "1. ಲಸಿಕೆಗಳನ್ನು ಅವುಗಳ ಲೇಬಲ್ ಸೂಚಿಸಿರುವ ತಾಪಮಾನದಲ್ಲಿ ಇರಿಸಿ.\n"
            "2. ಸಂಗ್ರಹಣೆ ಮತ್ತು ಸಾಗಣೆಯ ಸಮಯದಲ್ಲಿ ತಾಪಮಾನವನ್ನು ಪರಿಶೀಲಿಸಿ.\n"
            "3. ತಾಪಮಾನ ವ್ಯತ್ಯಾಸ ಕಂಡುಬಂದರೆ ಅದನ್ನು ದಾಖಲಿಸಿ.\n"
            "4. ಮೇಲ್ವಿಚಾರಕರಿಗೆ ಅಥವಾ ಗುಣಮಟ್ಟಾಧಿಕಾರಿಗೆ ಮಾಹಿತಿ ನೀಡಿ.\n"
            "5. ಅನುಮೋದನೆ ಇಲ್ಲದೆ ಸಂಶಯಾಸ್ಪದ ಲಸಿಕೆಗಳನ್ನು ವಿತರಿಸಬೇಡಿ."
        )

    return None


def hindi_vaccine_temperature_fallback(message):
    text = message.lower()

    temperature_rise = (
        ("4" in text or "चार" in text)
        and ("6" in text or "छह" in text)
        and any(word in text for word in (
            "तापमान", "बढ़", "बढ़", "डिग्री"
        ))
    )


    refrigeration_failure = (
        any(word in text for word in (
            "रेफ्रिजरेशन",
            "शीतलन",
            "कूलिंग"
        ))
        and any(word in text for word in (
            "बंद",
            "खराब",
            "काम नहीं",
            "काम करना बंद"
        ))
    )

    if refrigeration_failure:
        return (
            "यदि वाहन की रेफ्रिजरेशन प्रणाली अचानक बंद हो जाए, "
            "तो चालक को ये कदम उठाने चाहिए:\n\n"
            "1. वाहन को सुरक्षित स्थान पर रोकें और स्थिति की जाँच करें।\n"
            "2. रेफ्रिजरेशन यूनिट की बिजली आपूर्ति और दिखाई देने वाली खराबी की जाँच करें।\n"
            "3. परिवहन पर्यवेक्षक या शीत श्रृंखला प्रभारी को तुरंत सूचित करें।\n"
            "4. तापमान की जाँच करें और सभी रीडिंग तथा घटना का समय दर्ज करें।\n"
            "5. अधिकृत तकनीकी सहायता प्राप्त करें।\n"
            "6. आवश्यकता होने पर टीकों को स्वीकृत वैकल्पिक शीत भंडारण में स्थानांतरित करें।\n\n"
            "ध्यान दें: संबंधित टीके के लेबल और स्वीकृत SOP का पालन करें। "
            "गुणवत्ता अधिकारी की अनुमति मिलने तक संदिग्ध टीकों का वितरण न करें।"
        )


    if temperature_rise:
        return (
            "यदि लसिकाओं को ले जा रहे वाहन का तापमान "
            "4°C से बढ़कर 6°C हो गया है, तो चालक को ये कदम उठाने चाहिए:\n\n"
            "1. तापमान की दोबारा जाँच करें और रीडिंग दर्ज करें।\n"
            "2. वाहन की शीतलन प्रणाली, दरवाजों और सील की जाँच करें।\n"
            "3. परिवहन पर्यवेक्षक या शीत श्रृंखला प्रभारी को तुरंत सूचित करें।\n"
            "4. तापमान की नियमित निगरानी करें और सभी रीडिंग दर्ज करें।\n"
            "5. यदि अनुमत तापमान सीमा पार हो गई है, तो गुणवत्ता अधिकारी से निर्देश लें।\n"
            "6. आवश्यकता होने पर टीकों को स्वीकृत वैकल्पिक शीत भंडारण में स्थानांतरित करें।\n\n"
            "ध्यान दें: केवल तापमान बढ़ने से यह निष्कर्ष न निकालें कि टीके खराब हो गए हैं। "
            "संबंधित टीके के लेबल और स्वीकृत SOP का पालन करें। "
            "गुणवत्ता अधिकारी की अनुमति मिलने तक संदिग्ध टीकों का वितरण न करें।"
        )

    return None



@app.post("/ai/chat", response_model=AIChatResponse)
def ai_chat(
    request: AIChatRequest,
    current_user: User = Depends(get_current_user),
):
    try:
        if request.language == "kn":
            answer = kannada_vaccine_temperature_fallback(
                request.message
            )

            if answer:
                return AIChatResponse(
                    response=answer,
                    model="CryoNexus Kannada Safety Guidance",
                    provider="local",
                )

        elif request.language == "hi":
            answer = hindi_vaccine_temperature_fallback(
                request.message
            )

            if answer:
                return AIChatResponse(
                    response=answer,
                    model="CryoNexus Hindi Safety Guidance",
                    provider="local",
                )

        answer = generate_response(
            request.message,
            request.max_tokens,
            request.language,
        )

        return AIChatResponse(response=answer)

        

    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    except FileNotFoundError:
        raise HTTPException(
            status_code=503,
            detail="Local AI model is unavailable.",
        )

    except Exception as exc:
        print("AI CHAT ERROR:", repr(exc), flush=True)
        raise HTTPException(
            status_code=503,
            detail="Local AI service is temporarily unavailable.",
        )

@app.post("/auth/signup", response_model=AccountResponse, status_code=201)
def signup(
    account_data: AccountSignup,
    db: Session = Depends(get_db),
):
    if account_data.account_type == "admin":
        configured_code = os.getenv("ADMIN_SIGNUP_CODE", "")
        submitted_code = account_data.admin_passcode or ""

        if not configured_code or not hmac.compare_digest(
            submitted_code,
            configured_code,
        ):
            raise HTTPException(
                status_code=403,
                detail="Admin signup code is invalid or not configured.",
            )

    account = User(
        name=account_data.name,
        email=account_data.email,
        password_hash=hash_password(account_data.password),
        role="admin" if account_data.account_type == "admin" else account_data.role,
        account_type=account_data.account_type,
        organization=account_data.organization.strip()
        or (
            "Karnataka State Cold-Chain Directorate"
            if account_data.account_type == "admin"
            else "Karnataka Cold Logistics"
        ),
    )

    db.add(account)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="An account with this email already exists.",
        )

    db.refresh(account)
    return account


@app.post("/auth/login", response_model=LoginResponse)
def login(
    credentials: AccountLogin,
    db: Session = Depends(get_db),
):
    statement = select(User).where(
        User.email == credentials.email,
        User.account_type == credentials.account_type,
    )
    account = db.scalar(statement)

    if account is None or not verify_password(
        credentials.password,
        account.password_hash,
    ):
        raise HTTPException(
            status_code=401,
            detail="Email or password is incorrect.",
        )
    if account.status != "Active":
        raise HTTPException(
            status_code=403,
            detail="This account is suspended.",
        )

    token = secrets.token_urlsafe(32)
    expires_at = datetime.now(timezone.utc) + timedelta(hours=8)

    login_session = UserSession(
        user_id=account.id,
        token_hash=hashlib.sha256(token.encode("utf-8")).hexdigest(),
        expires_at=expires_at,
    )
    db.add(login_session)
    db.commit()

    account_data = AccountResponse.model_validate(account).model_dump()

    return {
        **account_data,
        "access_token": token,
        "token_type": "bearer",
        "expires_at": expires_at,
    }

@app.post("/shipments", response_model=ShipmentResponse, status_code=201)
def create_shipment(
    shipment_data: ShipmentCreate,
    db: Session = Depends(get_db),
    _current_user: User = Depends(get_current_user),
):
    shipment = Shipment(**shipment_data.model_dump())
    db.add(shipment)

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="A shipment with that code already exists.",
        )

    db.refresh(shipment)
    return shipment


@app.get("/shipments", response_model=list[ShipmentResponse])
def list_shipments(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    statement = select(Shipment)

    # Admin can view all shipments
    if current_user.account_type != "admin":
        statement = statement.where(
            Shipment.assigned_operator_id == current_user.id
        )

    statement = statement.order_by(Shipment.id)

    return db.scalars(statement).all()


@app.get("/operator/dashboard-summary")
def get_operator_dashboard_summary(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # 1. Get shipments assigned to the logged-in operator
    shipments = db.scalars(
        select(Shipment).where(
            Shipment.assigned_operator_id == current_user.id
        )
    ).all()

    total_shipments = len(shipments)

    # 2. Get fleet policy
    policy = db.get(FleetPolicy, 1)

    max_temp_drift = (
        policy.max_temp_drift if policy else 2.5
    )

    battery_threshold = (
        policy.battery_alarm_percent if policy else 35
    )

    compliant_count = 0
    assessed_count = 0
    battery_values = []
    low_battery_count = 0
    open_incident_count = 0

    # 3. Analyse each assigned shipment
    for shipment in shipments:

        # Latest temperature reading
        latest_temperature = db.scalar(
            select(TelemetryReading)
            .where(
                TelemetryReading.shipment_id == shipment.id
            )
            .order_by(TelemetryReading.recorded_at.desc())
            .limit(1)
        )

        if latest_temperature is not None:
            assessed_count += 1

            deviation = abs(
                latest_temperature.temperature_c
                - shipment.required_temp_c
            )

            if deviation <= max_temp_drift:
                compliant_count += 1

        # Latest battery reading
        latest_battery = db.scalar(
            select(BatteryReading)
            .where(
                BatteryReading.shipment_id == shipment.id
            )
            .order_by(BatteryReading.recorded_at.desc())
            .limit(1)
        )

        if latest_battery is not None:
            battery_values.append(
                latest_battery.battery_percent
            )

            if latest_battery.battery_percent < battery_threshold:
                low_battery_count += 1

        # Open incidents associated with this shipment
        incidents = db.scalars(
    select(Incident).where(
        Incident.status == "Open",
        or_(
            Incident.shipment_id == shipment.id,
            (
                Incident.shipment_id.is_(None)
                & Incident.title.contains(
                    f"Shipment {shipment.shipment_code}"
                )
            ),
        ),
    )
).all()

        open_incident_count += len(incidents)

    # 4. Calculate temperature compliance percentage
    temperature_compliance = (
        round((compliant_count / assessed_count) * 100, 2)
        if assessed_count > 0
        else None
    )

    # 5. Calculate average latest battery percentage
    average_battery = (
        round(sum(battery_values) / len(battery_values), 2)
        if battery_values
        else None
    )

    # 6. Return dashboard summary
    return {
        "total_shipments": total_shipments,
        "temperature_compliance": temperature_compliance,
        "temperature_assessed": assessed_count,
        "open_incidents": open_incident_count,
        "average_battery": average_battery,
        "battery_monitored": len(battery_values),
        "low_battery_shipments": low_battery_count,
    }



def _build_recovery_ai_fallback(result, shipment_context, description):
    provenance = result.get("input_provenance") or {}

    def value_text(value, unit=""):
        if value is None:
            return "not recorded"
        if isinstance(value, (int, float)) and float(value).is_integer():
            value = int(value)
        return f"{value}{unit}"

    def location_text(location):
        values = [
            location.get("location"),
            location.get("taluk"),
            location.get("district"),
        ]
        return ", ".join(value for value in values if value) or "not recorded"

    reported_hazards = result.get("reported_hazards") or {}

    next_steps = []

    if reported_hazards.get("refrigeration_failure_reported"):
        next_steps.append(
            "An operator-reported refrigeration failure requires immediate "
            "inspection and verification, even if the recorded status is operational."
        )

    if reported_hazards.get("battery_failure_reported"):
        next_steps.append(
            "An operator-reported battery failure requires immediate "
            "battery and reefer-power verification, even if the recorded "
            "battery status is normal."
        )

    if reported_hazards.get("severe_weather_reported"):
        next_steps.append(
            "Severe weather was reported and requires verification of "
            "current road and operating conditions."
        )
    
    if result.get("fuel_status") == "Critically low fuel":
        next_steps.append(
            "Confirm remaining fuel range and identify a verified safe "
            "refueling option before considering a detour."
        )
    if result.get("disruption_type") == "route_blockage":
        next_steps.append(
            "Verify the obstruction location and current road conditions; "
            "validate any detour against fleet policy before rerouting."
        )
    if result.get("battery_status") == "Not monitored":
        next_steps.append(
            "Obtain battery or reefer-power telemetry; unmonitored status "
            "is unknown, not safe."
        )

    lines = [
        "AI explanation could not be used; the deterministic "
        "assessment remains authoritative.",
        f"Operator-reported disruption: {description}",
        (
            f"Cargo temperature: "
            f"{value_text(shipment_context.get('current_temperature_c'), ' °C')}; "
            f"required: "
            f"{value_text(shipment_context.get('required_temperature_c'), ' °C')} "
            f"({result.get('temperature_status')}; source: "
            f"{provenance.get('temperature', 'not recorded')})."
        ),
        (
            f"Fuel: {value_text(shipment_context.get('fuel_percent'), '%')} "
            f"({result.get('fuel_status')}; source: "
            f"{provenance.get('fuel', 'not recorded')})."
        ),
        (
            f"Estimated delay: "
            f"{value_text(result.get('estimated_total_delay_hours'), ' hours')} "
            f"(source: {provenance.get('delay', 'not recorded')})."
        ),
        (
            f"Refrigeration: {result.get('refrigeration_status')} "
            f"(source: {provenance.get('refrigeration', 'not recorded')})."
        ),
        (
    f"Battery: {result.get('battery_status')} "
    f"(source: {provenance.get('battery', 'not recorded')})."
    if result.get("battery_status") != "Not monitored"
    else (
        "Battery: Not monitored; battery data is unavailable. "
        "Do not assume reefer power resilience is safe."
    )
),
        (
            f"Deterministic risk: {result.get('risk_level')} "
            f"({value_text(result.get('risk_score'))}/100)."
        ),
        (
            f"Shipment corridor: {location_text(shipment_context.get('origin', {}))} "
            f"to {location_text(shipment_context.get('destination', {}))}. "
            "The reported road condition and any alternative route have not "
            "been independently verified."
        ),
        "Depot availability has not been verified by this assessment.",
        f"Deterministic recommendation: {result.get('recommended_action')}",
    ]

    if next_steps:
        lines.append("Immediate checks: " + " ".join(next_steps))

    return "\n".join(lines)



def _contains_overall_safety_claim(answer):
    normalized = answer.casefold()

    shipment_pattern = (
        r"(?:the\s+)?"
        r"(?:shipment|cargo|vehicle|load|consignment)"
    )

    positive_safety_claim = re.compile(
        shipment_pattern
        + r"\s+"
        + r"(?:(?:currently|completely|fully|entirely|still|now)\s+)*"
        + r"(?:is|are|remains|seems|appears|looks|will be|should be|can be)"
        + r"\s+"
        + r"(?:(?:currently|completely|fully|entirely|still|now)\s+)*"
        + r"(?:safe|secure|fine|okay|out of danger)\b"
    )

    no_risk_claim = re.compile(
        r"(?:there\s+is\s+)?no\s+risk\s+to\s+"
        + shipment_pattern
        + r"\b"
    )

    not_at_risk_claim = re.compile(
        shipment_pattern
        + r"\s+(?:is|are|remains)\s+not\s+at\s+risk\b"
    )

    sentences = re.split(r"(?<=[.!?;])\s+|\n+", normalized)

    for sentence in sentences:
        if (
            positive_safety_claim.search(sentence)
            or no_risk_claim.search(sentence)
            or not_at_risk_claim.search(sentence)
        ):
            return True

    translated_claims = (
        "शिपमेंट सुरक्षित है",
        "कार्गो सुरक्षित है",
        "माल सुरक्षित है",
        "शिपमेंट में कोई जोखिम नहीं",
        "ಕಾರ್ಗೋ ಸುರಕ್ಷಿತವಾಗಿದೆ",
        "ಸರಕು ಸುರಕ್ಷಿತವಾಗಿದೆ",
        "ಸರಕಿಗೆ ಯಾವುದೇ ಅಪಾಯವಿಲ್ಲ",
        "சரக்கு பாதுகாப்பாக உள்ளது",
        "சரக்குக்கு ஆபத்து இல்லை",
        "షిప్మెంట్ సురక్షితంగా ఉంది",
        "సరుకు సురక్షితంగా ఉంది",
        "సరుకుకు ప్రమాదం లేదు",
    )

    return any(term in normalized for term in translated_claims)


def _contains_assessment_contradiction(answer, result):
    normalized = answer.casefold()

    # Temperature must agree with the deterministic assessment.
    if result.get("temperature_status") == "Within permitted range":
        if re.search(
            r"temperature.{0,100}(outside|exceeds|exceeded|excursion|out of range)"
            r"|(?:outside|exceeds|exceeded|excursion).{0,100}temperature"
            r"|falls outside the required range",
            normalized,
        ):
            return True

    elif result.get("temperature_status") == "Temperature excursion detected":
        if re.search(
            r"temperature.{0,100}(within the permitted range|within permitted range)"
            r"|temperature is within range",
            normalized,
        ):
            return True

    # Fuel claims must agree with the backend fuel status.
    fuel_status = result.get("fuel_status")

    if fuel_status == "Fuel level is adequate":
        if re.search(
            r"critically low fuel|critical fuel condition|"
            r"low fuel condition|fuel shortage|insufficient fuel|"
            r"fuel.{0,35}(?:critically low|critical|too low)",
            normalized,
        ):
            return True

    elif fuel_status == "Critically low fuel":
        if re.search(
            r"fuel.{0,35}(?:adequate|sufficient|normal)|"
            r"(?:adequate|sufficient|normal).{0,35}fuel",
            normalized,
        ):
            return True

    # Reported blockage must not be described as absent.
    if result.get("disruption_type") == "route_blockage":
        if re.search(
            r"(?:no|not any|without)\s+(?:(?:reported|existing|actual)\s+)?"
            r"(?:road\s+|route\s+|traffic\s+)?"
            r"(?:blockage|obstruction|roadblock)"
            r"|no road blockage was reported"
            r"|there is no road blockage",
            normalized,
        ):
            return True

    # Refrigeration claims must agree with the backend status.
    if result.get("refrigeration_status") == "Operational":
        if re.search(
            r"refrigeration failure|cooling failure|"
            r"refrigeration unit is not working|"
            r"cooling system has failed",
            normalized,
        ):
            return True

    # Battery claims must agree with the backend status.
    if result.get("battery_status") == "Battery level is normal":
        if re.search(
            r"critically low battery|low battery condition|"
            r"battery failure|battery level is low",
            normalized,
        ):
            return True

    

    # Reject unsupported uncertainty claims when readings are recorded.
    if (
        fuel_status == "Fuel level is adequate"
        and re.search(r"uncertaint\w*.{0,80}fuel|fuel.{0,80}uncertaint\w*", normalized)
    ):
        return True

    if (
        result.get("battery_status") == "Battery level is normal"
        and re.search(
            r"uncertaint\w*.{0,80}battery|battery.{0,80}uncertaint\w*",
            normalized,
        )
    ):
        return True

    if (
        result.get("temperature_status") == "Within permitted range"
        and re.search(
            r"uncertaint\w*.{0,80}temperature|"
            r"temperature.{0,80}uncertaint\w*",
            normalized,
        )
    ):
        return True
    return False


@app.post(
    "/shipments/{shipment_code}/analyze-recovery",
    response_model=RecoveryAnalysisResponse,
)
def analyze_shipment_recovery(
    shipment_code: str,
    request: RecoveryAnalysisRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # 1. Use a saved shipment when available; otherwise allow only an
    # authenticated, non-persisted Situation analysis with complete inputs.
    shipment = db.scalar(
        select(Shipment).where(
            Shipment.shipment_code == shipment_code
        )
    )

    if request.shipment_code != shipment_code:
        raise HTTPException(
            status_code=400,
            detail="Shipment code in request does not match URL.",
        )

    saved_shipment = shipment is not None
    latest_temperature = None
    latest_battery = None

    if saved_shipment:
        verify_shipment_access(shipment, current_user)
        latest_temperature = db.scalar(
            select(TelemetryReading)
            .where(TelemetryReading.shipment_id == shipment.id)
            .order_by(TelemetryReading.recorded_at.desc())
            .limit(1)
        )
        latest_battery = db.scalar(
            select(BatteryReading)
            .where(BatteryReading.shipment_id == shipment.id)
            .order_by(BatteryReading.recorded_at.desc())
            .limit(1)
        )
    else:
        if (
            not request.allow_unsaved_analysis
            or request.analysis_mode not in {"situation", "emergency"}
        ):
            raise HTTPException(
                status_code=404,
                detail="Shipment not found. Save or select it before analysis.",
            )

        shipment = SimpleNamespace(
            shipment_code=shipment_code,
            product=request.product,
            product_category=request.product_category,
            current_temp_c=request.simulated_temperature_c,
            required_temp_c=request.simulated_required_temp_c,
            fuel_level_percent=request.simulated_fuel_percent,
            estimated_delay_hours=request.simulated_delay_hours,
            refrigeration_status=request.simulated_refrigeration_status,
            vehicle_id=request.vehicle_id,
            driver_name=request.driver_name,
            origin_district=request.origin_district,
            origin_taluk=request.origin_taluk,
            origin_location=request.origin_location,
            destination_district=request.destination_district,
            destination_taluk=request.destination_taluk,
            destination_location=request.destination_location,
        )


    # 6. Extract and validate emergency details using local Qwen
    effective_disruption_type = request.disruption_type
    effective_description = request.disruption_description
    effective_delay = request.additional_delay_hours
    effective_battery = request.simulated_battery_percent
    effective_temperature = request.simulated_temperature_c
    effective_required_temperature = request.simulated_required_temp_c
    effective_fuel = request.simulated_fuel_percent
    effective_refrigeration = request.simulated_refrigeration_status
    effective_simulated_delay = request.simulated_delay_hours
    extracted_fuel = None
    extracted_battery = None
    extracted_temperature = None
    extracted_required_temperature = None
    extracted_delay = None
    blocked_locations = []

    reported_hazards = {
        "refrigeration_failure_reported": False,
        "battery_failure_reported": False,
        "severe_weather_reported": False,
    }


    if request.analysis_mode == "emergency":
        try:
            extracted = extract_emergency_details(
                request.disruption_description,
                request.language,
            )
        except Exception:
            extracted = {}

        reported_hazards = {
            "refrigeration_failure_reported": (
                extracted.get("refrigeration_failure_reported") is True
            ),
            "battery_failure_reported": (
                extracted.get("battery_failure_reported") is True
            ),
            "severe_weather_reported": (
                extracted.get("severe_weather_reported") is True
            ),
        }

        def valid_extracted_number(key, minimum, maximum):
            value = extracted.get(key)

            if isinstance(value, bool) or not isinstance(value, (int, float)):
                return None

            if not math.isfinite(value) or not minimum <= value <= maximum:
                return None

            return float(value)

        extracted_fuel = valid_extracted_number("fuel_percent", 0, 100)
        extracted_battery = valid_extracted_number("battery_percent", 0, 100)
        extracted_temperature = valid_extracted_number("temperature_c", -100, 100)
        extracted_required_temperature = valid_extracted_number(
            "required_temperature_c", -100, 100
        )
        extracted_delay = valid_extracted_number(
            "additional_delay_hours", 0, 48
        )

        blocked_locations = extracted.get("blocked_locations", [])

        if not isinstance(blocked_locations, list):
            blocked_locations = []

        blocked_locations = [
            location.strip()
            for location in blocked_locations
            if isinstance(location, str) and location.strip()
        ]

        if extracted_fuel is not None:
            effective_fuel = extracted_fuel

        if extracted_battery is not None:
            effective_battery = extracted_battery

        if extracted_temperature is not None:
            effective_temperature = extracted_temperature

        if extracted_required_temperature is not None:
            effective_required_temperature = extracted_required_temperature

        if extracted_delay is not None:
            effective_delay = extracted_delay



        if extracted.get("road_blockage_reported") is True:
            effective_disruption_type = "route_blockage"

        elif extracted.get("vehicle_breakdown_reported") is True:
            effective_disruption_type = "vehicle_breakdown"

    # 7. Retrieve fleet policy
    policy = db.get(FleetPolicy, 1)


    max_temp_drift = (
        policy.max_temp_drift if policy else 2.5
    )

    battery_alarm_percent = (
        policy.battery_alarm_percent if policy else 35
    )

    # 7. Run the recovery assessment
    result = analyze_recovery(
                shipment=shipment,
        disruption_type=effective_disruption_type,
        disruption_description=request.disruption_description,
        additional_delay_hours=effective_delay,
        simulated_battery_percent=effective_battery,
        latest_temperature=latest_temperature,
        latest_battery=latest_battery,
        max_temp_drift=max_temp_drift,
        battery_alarm_percent=battery_alarm_percent,
        simulated_temperature_c=effective_temperature,
        simulated_required_temp_c=effective_required_temperature,
        simulated_fuel_percent=effective_fuel,
        simulated_refrigeration_status=effective_refrigeration,
        simulated_delay_hours=effective_simulated_delay,
        reported_hazards=reported_hazards,    
    )

    result["reported_hazards"] = reported_hazards

    def value_source(operator_value, stored_value, telemetry_value=None):
        if request.analysis_mode == "simulation":
            return "what-if simulation"
        if operator_value is not None:
            return "operator-entered form"
        if telemetry_value is not None:
            return "latest telemetry"
        if stored_value is not None:
            return "saved shipment record"
        return "not recorded"

    result["input_provenance"] = {
        "shipment": (
            "saved shipment record"
            if saved_shipment
            else "authenticated, unsaved operator form; not persisted"
        ),
        "product": (
            "operator-entered form"
            if request.product
            else "saved shipment record"
            if saved_shipment
            else "not recorded"
        ),
                "temperature": (
            "local extraction from emergency description"
            if extracted_temperature is not None
            else value_source(
                request.simulated_temperature_c,
                getattr(shipment, "current_temp_c", None),
                getattr(latest_temperature, "temperature_c", None),
            )
        ),
        "required_temperature": (
            "local extraction from emergency description"
            if extracted_required_temperature is not None
            else value_source(
                request.simulated_required_temp_c,
                getattr(shipment, "required_temp_c", None),
            )
        ),
        "fuel": (
            "local Qwen extraction from emergency description"
            if extracted_fuel is not None
            else value_source(
                request.simulated_fuel_percent,
                getattr(shipment, "fuel_level_percent", None),
            )
        ),
        "delay": (
            "local Qwen extraction from emergency description"
            if extracted_delay is not None
            else value_source(
                request.simulated_delay_hours,
                getattr(shipment, "estimated_delay_hours", None),
            )
        ),
        "refrigeration": (
            "local Qwen extraction from emergency description"
            if effective_refrigeration != request.simulated_refrigeration_status
            else value_source(
                request.simulated_refrigeration_status,
                getattr(shipment, "refrigeration_status", None),
            )
        ),
        "battery": (
    "local extraction from emergency description"
    if extracted_battery is not None
    else value_source(
        request.simulated_battery_percent,
        None,
        getattr(latest_battery, "battery_percent", None),
    )
),
        "description": "operator-entered text or voice transcription",
    }

    if not (request.product or getattr(shipment, "product", None)):
        result["uncertainties"].append("Product details are not recorded.")

    if not (
        request.origin_district or getattr(shipment, "origin_district", None)
    ) or not (
        request.destination_district
        or getattr(shipment, "destination_district", None)
    ):
        result["uncertainties"].append(
            "Origin or destination details are not recorded."
        )

    if result["uncertainties"]:
        result["analysis_status"] = "Assessment completed with missing data"


    # 8. Generate a live AI explanation from the recovery assessment
    def resolved_input(operator_value, telemetry_value=None, stored_value=None):
        if operator_value is not None:
            return operator_value
        if telemetry_value is not None:
            return telemetry_value
        return stored_value

    shipment_context = {
        "product": request.product or getattr(shipment, "product", None),
        "product_category": request.product_category
        or getattr(shipment, "product_category", None),
        "quantity_kg": request.quantity_kg,
        "vehicle_id": request.vehicle_id or getattr(shipment, "vehicle_id", None),
                "current_temperature_c": resolved_input(
            effective_temperature,
            getattr(latest_temperature, "temperature_c", None),
            getattr(shipment, "current_temp_c", None),
        ),
        "required_temperature_c": resolved_input(
            effective_required_temperature,
            stored_value=getattr(shipment, "required_temp_c", None),
        ),
        "fuel_percent": resolved_input(
            effective_fuel,
            stored_value=getattr(shipment, "fuel_level_percent", None),
        ),
        "battery_percent": resolved_input(
            effective_battery,
            getattr(latest_battery, "battery_percent", None),
        ),
        "delay_hours": (
            (getattr(shipment, "estimated_delay_hours", None) or 0)
            + effective_delay
        ),
        "refrigeration_status": resolved_input(
            effective_refrigeration,
            stored_value=getattr(shipment, "refrigeration_status", None),
        ),
        "origin": {
            "district": request.origin_district
            or getattr(shipment, "origin_district", None),
            "taluk": request.origin_taluk
            or getattr(shipment, "origin_taluk", None),
            "location": request.origin_location
            or getattr(shipment, "origin_location", None),
        },
        "destination": {
            "district": request.destination_district
            or getattr(shipment, "destination_district", None),
            "taluk": request.destination_taluk
            or getattr(shipment, "destination_taluk", None),
            "location": request.destination_location
            or getattr(shipment, "destination_location", None),
        },
    }

    route_source = (
        "operator-entered form"
        if any(
            (
                request.origin_district,
                request.origin_taluk,
                request.origin_location,
                request.destination_district,
                request.destination_taluk,
                request.destination_location,
            )
        )
        else "saved shipment record"
        if saved_shipment
        else "not recorded"
    )
    ai_context = json.dumps(
        {
            "shipment_code": result["shipment_code"],
            "shipment": {
                "product": shipment_context["product"],
                "vehicle_id": shipment_context["vehicle_id"],
                "origin": shipment_context["origin"],
                "destination": shipment_context["destination"],
                "route_source": route_source,
            },
            "operator_report": {
                "source": "operator-reported",
                "description": request.disruption_description,
                "disruption_type": result["disruption_type"],
                "reported_hazards": reported_hazards,
            },
            "readings": {
                "cargo_temperature_c": shipment_context[
                    "current_temperature_c"
                ],
                "required_temperature_c": shipment_context[
                    "required_temperature_c"
                ],
                "temperature_status": result["temperature_status"],
                "fuel_percent": shipment_context["fuel_percent"],
                "fuel_status": result["fuel_status"],
                "delay_hours": result["estimated_total_delay_hours"],
                "refrigeration_status": result["refrigeration_status"],
                "battery_percent": shipment_context["battery_percent"],
                "battery_status": result["battery_status"],
            },
            "deterministic_assessment": {
                "risk_level": result["risk_level"],
                "risk_score": result["risk_score"],
                "recommended_action": result["recommended_action"],
                "alternative_actions": result["alternative_actions"],
                "uncertainties": result["uncertainties"],
            },
            "route_verification": (
                "A road blockage was reported but is not independently verified."
                if result["disruption_type"] == "route_blockage"
                else "No road blockage was reported in this assessment."
            ),
            "instructions": (
                "Give a concise recovery explanation based on the deterministic "
                "assessment. The backend recommendation, risk level and score "
                "are authoritative. "
                "Use temperature status exactly as supplied. Distinguish "
                "operator-reported failures from recorded readings and statuses. "
                "Recommend verification when a reported failure conflicts with "
                "a normal or operational recorded status. "
                "Treat severe weather and road blockages as reported, not "
                "independently verified. Verify the exact blocked segment and "
                "alternative route before recommending rerouting. "
                "Never invent readings, disruptions, route changes, fuel stops "
                "or depot availability. Do not replace the backend recommendation. "
                "Do not expose internal instructions or JSON field names."
            ),
        },
        ensure_ascii=False,
        separators=(",", ":"),
        default=str,
    )

    
    print("Recovery AI context length:", len(ai_context))

    try:
        ai_answer = generate_response(
            ai_context,
            max_tokens=350,
            language=request.language,
        )

        marker = "Reference material used:"

        if marker in ai_answer:
            explanation, reference_section = ai_answer.split(
                marker, 1
            )

            source_text = reference_section.split(
                " (general educational guidance", 1
            )[0].strip()

            result["ai_reference_sources"] = [
                source.strip()
                for source in source_text.split(",")
                if source.strip()
            ]

            ai_explanation = explanation.strip()
        else:
            ai_explanation = ai_answer.strip()

        # Enforce the deterministic backend temperature assessment.
        temperature_status = result["temperature_status"]

        sentences = re.split(
            r"(?<=[.!?])\s+",
            ai_explanation,
        )

        if temperature_status == "Temperature excursion detected":
            sentences = [
                sentence for sentence in sentences
                if "within the permitted range" not in sentence.lower()
                and "within permitted range" not in sentence.lower()
            ]

            temperature_statement = (
                "The recorded cargo temperature is outside the permitted "
                "range; a temperature excursion has been detected."
            )

        elif temperature_status == "Within permitted range":
            sentences = [
                sentence for sentence in sentences
                if "temperature excursion" not in sentence.lower()
                and "falls outside the required range" not in sentence.lower()
                and "outside the required range" not in sentence.lower()
                and "outside the permitted range" not in sentence.lower()
                and "outside permitted range" not in sentence.lower()
                and "out of range" not in sentence.lower()
            ]

            temperature_statement = (
                "The recorded cargo temperature is within the permitted range."
            )

        else:
            sentences = [
                sentence for sentence in sentences
                if "temperature excursion" not in sentence.lower()
                and "within the permitted range" not in sentence.lower()
                and "within permitted range" not in sentence.lower()
            ]

            temperature_statement = (
                "The cargo temperature status cannot be verified from "
                "the available reading."
            )

        corrected_explanation = (
            " ".join(
                sentence.strip()
                for sentence in sentences
                if sentence.strip()
            )
            + " "
            + temperature_statement
        )

        print("Recovery AI safety check:",
              _contains_overall_safety_claim(corrected_explanation))

        print("Recovery AI contradiction check:",
              _contains_assessment_contradiction(
                  corrected_explanation, result
              ))

        if _contains_overall_safety_claim(corrected_explanation):
            raise ValueError(
                "AI response made an unsupported overall safety claim."
            )

        if _contains_assessment_contradiction(corrected_explanation, result):
            raise ValueError(
                "AI response contradicted the deterministic assessment."
            )

        result["ai_explanation"] = corrected_explanation
        result["ai_status"] = "generated"


    except Exception as exc:
        print("Recovery AI response unavailable or rejected:", str(exc))

        result["ai_status"] = "unavailable"
        result["ai_explanation"] = _build_recovery_ai_fallback(
            result,
            shipment_context,
            request.disruption_description,
        )

    # 9. Return the complete recovery assessment
    result["blocked_locations"] = blocked_locations
    return result


@app.post(
    "/shipments/{shipment_code}/hub-pre-alert",
    response_model=BroadcastAlertResponse,
    status_code=201,
)
def create_hub_pre_alert(
    shipment_code: str,
    alert_data: BroadcastAlertCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # Verify that the shipment exists
    shipment = db.scalar(
        select(Shipment).where(
            Shipment.shipment_code == shipment_code
        )
    )

    if shipment is None:
        raise HTTPException(
            status_code=404,
            detail="Shipment not found.",
        )

    # Verify that the logged-in user can access this shipment
    verify_shipment_access(shipment, current_user)

    # Save the hub pre-alert using the existing alert table
    alert = BroadcastAlert(
        message=alert_data.message,
        created_by_user_id=current_user.id,
    )

    db.add(alert)
    db.commit()
    db.refresh(alert)

    return alert

@app.post(
    "/shipments/{shipment_code}/recovery-approval",
    response_model=RecoveryApprovalResponse,
    status_code=201,
)
def approve_recovery_plan(
    shipment_code: str,
    approval_data: RecoveryApprovalCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    shipment = db.scalar(
        select(Shipment).where(
            Shipment.shipment_code == shipment_code
        )
    )

    if shipment is None:
        raise HTTPException(
            status_code=404,
            detail="Shipment not found.",
        )

    verify_shipment_access(shipment, current_user)

    approval = RecoveryApproval(
        shipment_id=shipment.id,
        recommended_action=approval_data.recommended_action,
        status="Approved",
        approved_by_user_id=current_user.id,
        approved_at=datetime.now(timezone.utc),
        notes=approval_data.notes,
    )

    db.add(approval)
    db.commit()
    db.refresh(approval)

    return approval


@app.get(
    "/shipments/{shipment_code}/recovery-approval",
    response_model=RecoveryApprovalResponse | None,
)
def get_recovery_approval(
    shipment_code: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    shipment = db.scalar(
        select(Shipment).where(
            Shipment.shipment_code == shipment_code
        )
    )

    if shipment is None:
        raise HTTPException(
            status_code=404,
            detail="Shipment not found.",
        )

    verify_shipment_access(shipment, current_user)

    approval = db.scalar(
        select(RecoveryApproval)
        .where(RecoveryApproval.shipment_id == shipment.id)
        .order_by(RecoveryApproval.created_at.desc())
    )

    return approval


@app.post(
    "/shipments/{shipment_code}/decision-history",
    response_model=DecisionHistoryResponse,
    status_code=201,
)
def create_decision_history(
    shipment_code: str,
    history_data: DecisionHistoryCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    shipment = db.scalar(
        select(Shipment).where(Shipment.shipment_code == shipment_code)
    )

    if shipment is None:
        raise HTTPException(status_code=404, detail="Shipment not found.")

    verify_shipment_access(shipment, current_user)

    record = DecisionHistory(
        shipment_id=shipment.id,
        user_id=current_user.id,
        decision=history_data.decision,
        reason=history_data.reason,
        source=history_data.source,
        risk_level=history_data.risk_level,
        risk_score=history_data.risk_score,
    )

    db.add(record)
    db.commit()
    db.refresh(record)

    return {
        "id": record.id,
        "shipment_id": record.shipment_id,
        "user_id": record.user_id,
        "shipment_code": shipment.shipment_code,
        "decision": record.decision,
        "reason": record.reason,
        "source": record.source,
        "risk_level": record.risk_level,
        "risk_score": record.risk_score,
        "created_at": record.created_at,
    }


@app.get(
    "/decision-history",
    response_model=list[DecisionHistoryResponse],
)
def list_decision_history(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    statement = (
        select(DecisionHistory, Shipment.shipment_code)
        .join(
            Shipment,
            DecisionHistory.shipment_id == Shipment.id,
        )
    )

    if current_user.account_type != "admin":
        statement = statement.where(
            Shipment.assigned_operator_id == current_user.id
        )

    statement = statement.order_by(
        DecisionHistory.created_at.desc()
    )

    rows = db.execute(statement).all()

    return [
        {
            "id": record.id,
            "shipment_id": record.shipment_id,
            "user_id": record.user_id,
            "shipment_code": shipment_code,
            "decision": record.decision,
            "reason": record.reason,
            "source": record.source,
            "risk_level": record.risk_level,
            "risk_score": record.risk_score,
            "created_at": record.created_at,
        }
        for record, shipment_code in rows
    ]


@app.post(
    "/shipments/{shipment_code}/readings",
    response_model=TelemetryReadingResponse,
    status_code=201,
)
def add_temperature_reading(
    shipment_code: str,
    reading_data: TelemetryReadingCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # 1. Find the shipment
    shipment = db.scalar(
        select(Shipment).where(
            Shipment.shipment_code == shipment_code
        )
    )

    if shipment is None:
        raise HTTPException(
            status_code=404,
            detail="Shipment not found."
        )
    verify_shipment_access(shipment, current_user)

    

    # 2. Retrieve fleet policy
    policy = db.get(FleetPolicy, 1)

    # Use the default threshold if no policy exists yet
    max_temp_drift = (
        policy.max_temp_drift if policy is not None else 2.5
    )

    # 3. Create temperature reading
    reading = TelemetryReading(
        shipment_id=shipment.id,
        temperature_c=reading_data.temperature_c,
        source="operator",
        note=reading_data.note,
    )

    # 4. Update shipment's current temperature
    shipment.current_temp_c = reading_data.temperature_c

    # 5. Calculate temperature deviation
    temperature_deviation = abs(
        reading_data.temperature_c - shipment.required_temp_c
    )

    # 6. Check whether temperature exceeds policy
    if temperature_deviation > max_temp_drift:

        incident_title = (
            f"Temperature excursion detected - "
            f"Shipment {shipment.shipment_code}"
        )

        # 7. Check for an existing open incident
        existing_incident = db.scalar(
            select(Incident).where(
                Incident.title == incident_title,
                Incident.status == "Open",
            )
        )

        # 8. Create incident only if no open incident exists
        if existing_incident is None:

            severity = (
                "Critical"
                if temperature_deviation >= max_temp_drift * 2
                else "High"
            )

            incident = Incident(
            shipment_id=shipment.id,
            title=incident_title,
            vehicle_id=shipment.vehicle_id or "Unassigned",
            driver_name=shipment.driver_name or "Unassigned",
            severity=severity,
            status="Open",
       )

            db.add(incident)

    # 9. Save reading, shipment update and incident together
    db.add(reading)
    db.commit()
    db.refresh(reading)

    # 10. Return telemetry response
    return {
        "id": reading.id,
        "shipment_code": shipment.shipment_code,
        "temperature_c": reading.temperature_c,
        "source": reading.source,
        "note": reading.note,
        "recorded_at": reading.recorded_at,
    }


@app.get(
    "/shipments/{shipment_code}/readings",
    response_model=list[TelemetryReadingResponse],
)
def list_temperature_readings(
    shipment_code: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    shipment = db.scalar(
        select(Shipment).where(Shipment.shipment_code == shipment_code)
    )

    if shipment is None:
        raise HTTPException(status_code=404, detail="Shipment not found.")

    verify_shipment_access(shipment, current_user)

    statement = (
        select(TelemetryReading)
        .where(TelemetryReading.shipment_id == shipment.id)
        .order_by(TelemetryReading.recorded_at.desc())
    )

    readings = db.scalars(statement).all()

    return [
        {
            "id": reading.id,
            "shipment_code": shipment.shipment_code,
            "temperature_c": reading.temperature_c,
            "source": reading.source,
            "note": reading.note,
            "recorded_at": reading.recorded_at,
        }
        for reading in readings
    ]


@app.patch(
    "/admin/shipments/{shipment_code}/assignment",
    response_model=ShipmentResponse,
)
def assign_shipment_vehicle(
    shipment_code: str,
    assignment_data: ShipmentAssignmentUpdate,
    db: Session = Depends(get_db),
    _admin: User = Depends(get_admin_user),
):
    shipment = db.scalar(
        select(Shipment).where(
            Shipment.shipment_code == shipment_code
        )
    )

    if shipment is None:
        raise HTTPException(
            status_code=404,
            detail="Shipment not found.",
        )

    # Update vehicle and driver
    shipment.vehicle_id = assignment_data.vehicle_id
    shipment.driver_name = assignment_data.driver_name

    # Update operator only if the field was provided
    if "assigned_operator_id" in assignment_data.model_fields_set:

        operator_id = assignment_data.assigned_operator_id

        if operator_id is not None:
            operator = db.get(User, operator_id)

            if operator is None or operator.account_type != "user":
                raise HTTPException(
                    status_code=404,
                    detail="Operator account not found.",
                )

            if operator.status != "Active":
                raise HTTPException(
                    status_code=400,
                    detail="Cannot assign shipment to a suspended operator.",
                )

        shipment.assigned_operator_id = operator_id

    # Synchronize existing open incidents for this shipment
    open_incidents = db.scalars(
        select(Incident).where(
            Incident.status == "Open",
            Incident.title.contains(
                f"Shipment {shipment.shipment_code}"
            ),
        )
    ).all()

    for incident in open_incidents:
        incident.vehicle_id = shipment.vehicle_id or "Unassigned"
        incident.driver_name = shipment.driver_name or "Unassigned"

    # Save shipment and incident changes together
    db.commit()
    db.refresh(shipment)

    return shipment

@app.patch(
    "/admin/shipments/{shipment_code}/location",
    response_model=ShipmentResponse,
)
def update_shipment_location(
    shipment_code: str,
    location_data: ShipmentLocationUpdate,
    db: Session = Depends(get_db),
    _admin: User = Depends(get_admin_user),
):
    shipment = db.scalar(
        select(Shipment).where(
            Shipment.shipment_code == shipment_code
        )
    )

    if shipment is None:
        raise HTTPException(
            status_code=404,
            detail="Shipment not found.",
        )

    location_fields = location_data.model_dump(exclude_unset=True)

    for field, value in location_fields.items():
        setattr(shipment, field, value)

    db.commit()
    db.refresh(shipment)

    return shipment


@app.patch(
    "/admin/shipments/{shipment_code}/operational-details",
    response_model=ShipmentResponse,
)
def update_shipment_operational_details(
    shipment_code: str,
    update_data: ShipmentOperationalUpdate,
    db: Session = Depends(get_db),
    _admin: User = Depends(get_admin_user),
):
    shipment = db.scalar(
        select(Shipment).where(
            Shipment.shipment_code == shipment_code
        )
    )

    if shipment is None:
        raise HTTPException(
            status_code=404,
            detail="Shipment not found.",
        )

    # Update only fields included in the request
    operational_fields = update_data.model_dump(exclude_unset=True)

    if not operational_fields:
        raise HTTPException(
            status_code=400,
            detail="Provide at least one field to update.",
        )

    for field, value in operational_fields.items():
        setattr(shipment, field, value)

    db.commit()
    db.refresh(shipment)

    return shipment



@app.post(
    "/shipments/{shipment_code}/battery-readings",
    response_model=BatteryReadingResponse,
    status_code=201,
)
def add_battery_reading(
    shipment_code: str,
    reading_data: BatteryReadingCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
): 
    

    # 1. Find the shipment
    shipment = db.scalar(
        select(Shipment).where(
            Shipment.shipment_code == shipment_code
        )
    )

    if shipment is None:
        raise HTTPException(
            status_code=404,
            detail="Shipment not found.",
        )
    verify_shipment_access(shipment, current_user)
    # 2. Retrieve fleet policy
    policy = db.get(FleetPolicy, 1)

    battery_threshold = (
        policy.battery_alarm_percent if policy is not None else 35
    )

    # 3. Create battery reading
    reading = BatteryReading(
        shipment_id=shipment.id,
        battery_percent=reading_data.battery_percent,
        source="operator",
        note=reading_data.note,
    )

    # 4. Check whether battery is below threshold
    if reading_data.battery_percent < battery_threshold:

        incident_title = (
            f"Reefer battery low - Shipment {shipment.shipment_code}"
        )

        # 5. Avoid duplicate open incidents
        existing_incident = db.scalar(
            select(Incident).where(
                Incident.title == incident_title,
                Incident.status == "Open",
            )
        )

        if existing_incident is None:

            severity = (
                "Critical"
                if reading_data.battery_percent <= battery_threshold / 2
                else "High"
            )

            incident = Incident(
    shipment_id=shipment.id,
    title=incident_title,
    vehicle_id=shipment.vehicle_id or "Unassigned",
    driver_name=shipment.driver_name or "Unassigned",
    severity=severity,
    status="Open",
)
            db.add(incident)

    # 6. Save reading and incident
    db.add(reading)
    db.commit()
    db.refresh(reading)

    # 7. Return response
    return {
        "id": reading.id,
        "shipment_code": shipment.shipment_code,
        "battery_percent": reading.battery_percent,
        "source": reading.source,
        "note": reading.note,
        "recorded_at": reading.recorded_at,
    }

@app.post(
    "/shipments/{shipment_code}/incidents",
    response_model=IncidentResponse,
    status_code=201,
)
def report_shipment_incident(
    shipment_code: str,
    payload: IncidentCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    shipment = db.scalar(
        select(Shipment).where(Shipment.shipment_code == shipment_code)
    )

    if shipment is None:
        raise HTTPException(status_code=404, detail="Shipment not found.")

    verify_shipment_access(shipment, current_user)

    incident = Incident(
        shipment_id=shipment.id,
        reported_by_user_id=current_user.id,
        title=f"{payload.incident_type} - Shipment {shipment.shipment_code}",
        description=payload.description,
        vehicle_id=shipment.vehicle_id or "Unassigned",
        driver_name=shipment.driver_name or "Unassigned",
        severity=payload.severity,
        status="Open",
    )

    db.add(incident)
    db.commit()
    db.refresh(incident)

    return incident

@app.post(
    "/shipments/{shipment_code}/validate-detour",
    response_model=DetourValidationResponse,
)
def validate_shipment_detour(
    shipment_code: str,
    detour_data: DetourValidationRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    shipment = db.scalar(
        select(Shipment).where(
            Shipment.shipment_code == shipment_code
        )
    )

    if shipment is None:
        raise HTTPException(
            status_code=404,
            detail="Shipment not found.",
        )
    verify_shipment_access(shipment, current_user)
    depot = db.get(Depot, detour_data.depot_id)

    if depot is None:
        raise HTTPException(
            status_code=404,
            detail="Depot not found.",
        )

    policy = db.get(FleetPolicy, 1)

    maximum_allowed = (
        policy.max_detour_radius_km
        if policy is not None
        else 50.0
    )

    permitted = (
        detour_data.detour_distance_km <= maximum_allowed
    )

    return {
        "shipment_code": shipment.shipment_code,
        "depot_id": depot.id,
        "detour_distance_km": detour_data.detour_distance_km,
        "maximum_allowed_km": maximum_allowed,
        "permitted": permitted,
        "message": (
            "Diversion permitted."
            if permitted
            else "Diversion rejected: maximum detour radius exceeded."
        ),
    }

@app.get(
    "/shipments/{shipment_code}/battery-readings",
    response_model=list[BatteryReadingResponse],
)
def list_battery_readings(
    shipment_code: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    shipment = db.scalar(
        select(Shipment).where(
            Shipment.shipment_code == shipment_code
        )
    )

    if shipment is None:
        raise HTTPException(
            status_code=404,
            detail="Shipment not found.",
        )
    verify_shipment_access(shipment, current_user)
    readings = db.scalars(
        select(BatteryReading)
        .where(BatteryReading.shipment_id == shipment.id)
        .order_by(BatteryReading.recorded_at.desc())
    ).all()

    return [
        {
            "id": reading.id,
            "shipment_code": shipment.shipment_code,
            "battery_percent": reading.battery_percent,
            "source": reading.source,
            "note": reading.note,
            "recorded_at": reading.recorded_at,
        }
        for reading in readings
    ]

@app.patch(
    "/admin/accounts/{user_id}/status",
    response_model=AccountResponse,
)
def update_account_status(
    user_id: int,
    status_data: AccountStatusUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(get_admin_user),
):
    account = db.get(User, user_id)
    if account is None:
        raise HTTPException(status_code=404, detail="Account not found.")

    if account.id == admin.id and status_data.status == "Suspended":
        raise HTTPException(
            status_code=400,
            detail="You cannot suspend your own admin account.",
        )

    account.status = status_data.status

    if status_data.status == "Suspended":
        db.execute(
            update(UserSession)
            .where(
                UserSession.user_id == account.id,
                UserSession.revoked_at.is_(None),
            )
            .values(revoked_at=datetime.now(timezone.utc))
        )

    db.commit()
    db.refresh(account)
    return account

@app.get("/admin/accounts", response_model=list[AccountResponse])
def list_accounts(
    db: Session = Depends(get_db),
    _admin: User = Depends(get_admin_user),
):
    statement = select(User).order_by(User.id)
    return db.scalars(statement).all()
@app.get("/depots", response_model=list[DepotResponse])
def list_depots(
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    statement = select(Depot).order_by(Depot.id)
    return db.scalars(statement).all()


@app.get("/shipments/{shipment_code}/optimize-depot")
async def optimize_shipment_recovery_depot(
    shipment_code: str,
    depot_required: bool | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    shipment = db.scalar(
        select(Shipment).where(
            Shipment.shipment_code == shipment_code
        )
    )

    if shipment is None:
        raise HTTPException(
            status_code=404,
            detail="Shipment not found."
        )

    verify_shipment_access(shipment, current_user)

    if depot_required is None:
        disruption = (shipment.disruption_description or "").strip().lower()
        depot_required = any(
            phrase in disruption
            for phrase in (
                "depot is required",
                "depot required",
                "cold storage is required",
                "cold storage required",
            )
        ) and not any(
            phrase in disruption
            for phrase in (
                "no depot is required",
                "depot is not required",
                "no cold storage is required",
                "cold storage is not required",
            )
        )

    if not depot_required:
        return {
            "shipment_code": shipment.shipment_code,
            "origin": shipment.origin_taluk or shipment.origin_district,
            "destination": (
                shipment.destination_taluk or shipment.destination_district
            ),
            "required_temperature_c": shipment.required_temp_c,
            "location_precision": "Routing not required",
            "traffic_included": False,
            **optimize_recovery_depot(
                depots=[],
                origin="",
                destination="",
                required_temp_c=shipment.required_temp_c,
                road_edges=[],
                depot_required=False,
            ),
        }

    location_mapping = {
        # Bengaluru region
        "bengaluru urban": "Bengaluru",
        "bengaluru": "Bengaluru",
        "bangalore": "Bengaluru",
        "bengaluru rural": "Devanahalli",
        "nelamangala": "Nelamangala",
        "devanahalli": "Devanahalli",

        # Southern Karnataka
        "mysuru": "Mysuru",
        "mysore": "Mysuru",
        "mandya": "Mandya",
        "maddur": "Maddur",
        "ramanagara": "Ramanagara",
        "chamarajanagar": "Chamarajanagar",
        "kollegal": "Chamarajanagar",

        # Central Karnataka
        "tumakuru": "Tumakuru",
        "tumkur": "Tumakuru",
        "tiptur": "Tiptur",
        "chitradurga": "Chitradurga",
        "davanagere": "Davanagere",
        "haveri": "Haveri",
        "shivamogga": "Shivamogga",
        "shimoga": "Shivamogga",
        "hosapete": "Hosapete",
        "hospet": "Hosapete",
        "ballari": "Ballari",
        "bellary": "Ballari",
        "vijayanagara": "Hosapete",

        # Malnad and coastal Karnataka
        "hassan": "Hassan",
        "kunigal": "Kunigal",
        "chikkamagaluru": "Chikkamagaluru",
        "chikmagalur": "Chikkamagaluru",
        "madikeri": "Madikeri",
        "kodagu": "Madikeri",
        "mangaluru": "Mangaluru",
        "mangalore": "Mangaluru",
        "dakshina kannada": "Mangaluru",
        "udupi": "Udupi",
        "karwar": "Karwar",
        "uttara kannada": "Karwar",

        # North Karnataka
        "hubballi": "Hubballi",
        "hubli": "Hubballi",
        "dharwad": "Dharwad",
        "gadag": "Gadag",
        "bagalkote": "Bagalkote",
        "bagalkot": "Bagalkote",
        "belagavi": "Belagavi",
        "belgaum": "Belagavi",
        "vijayapura": "Vijayapura",
        "bijapur": "Vijayapura",

        # Kalyana Karnataka
        "kalaburagi": "Kalaburagi",
        "gulbarga": "Kalaburagi",
        "bidar": "Bidar",
        "yadgir": "Yadgir",
        "raichur": "Raichur",
        "koppal": "Koppal",
        "kolar": "Kolar",
        "chikkaballapura": "Chikkaballapura",
        "chikkaballapur": "Chikkaballapura",
    }

    origin_value = (
        shipment.origin_taluk
        or shipment.origin_district
        or ""
    ).strip().lower()

    destination_value = (
        shipment.destination_taluk
        or shipment.destination_district
        or ""
    ).strip().lower()

    origin_district_value = (
        shipment.origin_district or ""
    ).strip().lower()

    destination_district_value = (
        shipment.destination_district or ""
    ).strip().lower()

    graph_origin = (
        location_mapping.get(origin_value)
        or location_mapping.get(origin_district_value)
    )

    graph_destination = (
        location_mapping.get(destination_value)
        or location_mapping.get(destination_district_value)
    )

    if not graph_origin or not graph_destination:
        raise HTTPException(
            status_code=400,
            detail={
                "message": "Shipment location is not supported by the current Karnataka route graph.",
                "origin": shipment.origin_district,
                "origin_taluk": shipment.origin_taluk,
                "destination": shipment.destination_district,
                "destination_taluk": shipment.destination_taluk
            }
        )

    
    depots = db.scalars(
        select(Depot).order_by(Depot.id)
    ).all()

    # Use actual coordinates where available.
    # Otherwise, geocode the location using Nominatim.
    headers = {
        "User-Agent": "CryoNexusAI/1.0 (depot recovery optimization)"
    }

    routing_errors = []

    try:
        async with httpx.AsyncClient(
            timeout=25.0,
            headers=headers,
        ) as client:

            async def geocode(query):
                if not query:
                    return None

                try:
                    response = await client.get(
                        "https://nominatim.openstreetmap.org/search",
                        params={
                            "q": query,
                            "format": "jsonv2",
                            "limit": 1,
                            "countrycodes": "in",
                        },
                    )
                    response.raise_for_status()
                    results = response.json()
                except (httpx.HTTPError, ValueError) as exc:
                    print("DEPOT GEOCODING ERROR:", repr(exc), flush=True)
                    routing_errors.append({
                        "service": "Nominatim",
                        "location": query,
                        "message": "Geocoding request failed.",
                    })
                    return None

                if results:
                    try:
                        return (
                            float(results[0]["lon"]),
                            float(results[0]["lat"]),
                        )
                    except (KeyError, TypeError, ValueError):
                        routing_errors.append({
                            "service": "Nominatim",
                            "location": query,
                            "message": "Geocoding response had no valid coordinates.",
                        })
                        return None

                await asyncio.sleep(1)
                return None

            async def geocode_candidates(candidates):
                for candidate in candidates:
                    if not candidate:
                        continue

                    coordinates = await geocode(candidate)
                    if coordinates:
                        return coordinates

                    await asyncio.sleep(1)

                return None

            origin_candidates = [
                f"{shipment.origin_location}, Karnataka, India"
                if shipment.origin_location else None,
                f"{shipment.origin_taluk}, Karnataka, India"
                if shipment.origin_taluk else None,
                f"{shipment.origin_district}, Karnataka, India"
                if shipment.origin_district else None,
            ]

            destination_candidates = [
                f"{shipment.destination_location}, Karnataka, India"
                if shipment.destination_location else None,
                f"{shipment.destination_taluk}, Karnataka, India"
                if shipment.destination_taluk else None,
                f"{shipment.destination_district}, Karnataka, India"
                if shipment.destination_district else None,
            ]

            origin_coordinates = await geocode_candidates(origin_candidates)

            await asyncio.sleep(1)

            destination_coordinates = await geocode_candidates(
                destination_candidates
            )

            if not origin_coordinates:
                routing_errors.append({
                    "service": "Nominatim",
                    "location": "shipment origin",
                    "message": "No verified coordinates were found.",
                })

            if not destination_coordinates:
                routing_errors.append({
                    "service": "Nominatim",
                    "location": "shipment destination",
                    "message": "No verified coordinates were found.",
                })

            depot_node_mapping = {
                "nelamangala": "Nelamangala",
                "mysuru": "Mysuru",
                "hubballi": "Hubballi",
                "belagavi": "Belagavi",
                "kalaburagi": "Kalaburagi",
                "mangaluru": "Mangaluru",
            }

            node_coordinates = {}
            if origin_coordinates:
                node_coordinates[graph_origin] = origin_coordinates
            if destination_coordinates:
                node_coordinates[graph_destination] = destination_coordinates

            for depot in depots:
                taluk = (depot.taluk or "").strip().lower()
                graph_node = depot_node_mapping.get(taluk)

                if not graph_node:
                    continue

                if (
                    depot.latitude is not None
                    and depot.longitude is not None
                ):
                    coordinates = (
                        float(depot.longitude),
                        float(depot.latitude),
                    )
                else:
                    depot_query = ", ".join(
                        value for value in [
                            depot.location,
                            depot.taluk,
                            depot.district,
                            "Karnataka",
                            "India",
                        ] if value
                    )

                    await asyncio.sleep(1)
                    coordinates = await geocode(depot_query)

                if not coordinates:
                    routing_errors.append({
                        "service": "Nominatim",
                        "depot_id": depot.id,
                        "message": "No verified coordinates were found.",
                    })
                    continue

                node_coordinates.setdefault(graph_node, coordinates)

            # Create actual OSRM road-distance edges.
            # Only shipment-to-depot, depot-to-destination,
            # and original shipment route edges are required.
            route_pairs = set()

            route_pairs.add(
                (graph_origin, graph_destination)
            )

            for depot in depots:
                taluk = (depot.taluk or "").strip().lower()
                graph_node = depot_node_mapping.get(taluk)
                if not graph_node:
                    continue

                if graph_node == graph_origin or graph_node == graph_destination:
                    continue

                route_pairs.add((graph_origin, graph_node))
                route_pairs.add((graph_node, graph_destination))

            road_edges = []

            for start_node, end_node in route_pairs:
                start_coordinates = node_coordinates.get(start_node)
                end_coordinates = node_coordinates.get(end_node)

                if not start_coordinates or not end_coordinates:
                    continue

                route_url = (
                    "https://router.project-osrm.org/route/v1/driving/"
                    f"{start_coordinates[0]},{start_coordinates[1]};"
                    f"{end_coordinates[0]},{end_coordinates[1]}"
                )

                try:
                    response = await client.get(
                        route_url,
                        params={
                            "overview": "false",
                            "steps": "false",
                        },
                    )
                    response.raise_for_status()
                    route_data = response.json()
                except (httpx.HTTPError, ValueError) as exc:
                    print("DEPOT OSRM ERROR:", repr(exc), flush=True)
                    routing_errors.append({
                        "service": "OSRM",
                        "from": start_node,
                        "to": end_node,
                        "message": "OSRM route request failed.",
                    })
                    continue

                if (
                    not isinstance(route_data, dict)
                    or route_data.get("code") != "Ok"
                    or not isinstance(route_data.get("routes"), list)
                    or not route_data["routes"]
                    or not isinstance(route_data["routes"][0], dict)
                ):
                    routing_errors.append({
                        "service": "OSRM",
                        "from": start_node,
                        "to": end_node,
                        "message": "OSRM did not return a verified route.",
                    })
                    continue

                distance_meters = route_data["routes"][0].get("distance")
                if (
                    not isinstance(distance_meters, (int, float))
                    or distance_meters <= 0
                ):
                    routing_errors.append({
                        "service": "OSRM",
                        "from": start_node,
                        "to": end_node,
                        "message": "OSRM route response had no valid distance.",
                    })
                    continue

                distance_km = distance_meters / 1000

                road_edges.append({
                    "from": start_node,
                    "to": end_node,
                    "distance_km": distance_km,
                    "verified": True,
                    "provider": "OSRM",
                })

            policy = db.get(FleetPolicy, 1)

            maximum_detour = (
                policy.max_detour_radius_km
                if policy is not None
                else 50.0
            )

            result = optimize_recovery_depot(
                depots=depots,
                origin=graph_origin,
                destination=graph_destination,
                required_temp_c=shipment.required_temp_c,
                road_edges=road_edges,
                depot_required=depot_required,
                blocked_roads=None,
                max_detour_km=maximum_detour,
                shipment_weight_kg=shipment.quantity_kg,
                routing_errors=routing_errors,
            )

            return {
                "shipment_code": shipment.shipment_code,
                "origin": graph_origin,
                "destination": graph_destination,
                "required_temperature_c": shipment.required_temp_c,
                "location_precision": "Geocoded coordinates where available",
                "distance_source": "OpenStreetMap / OSRM road distances",
                "traffic_included": False,
                **result,
            }

    except HTTPException:
        raise

    except httpx.HTTPError as exc:
        print("DEPOT ROUTING ERROR:", repr(exc), flush=True)

        raise HTTPException(
            status_code=503,
            detail="The external road-routing service is temporarily unavailable.",
        )


@app.get("/admin/fleet-policy", response_model=FleetPolicyResponse)
def get_fleet_policy(
    db: Session = Depends(get_db),
    _admin: User = Depends(get_admin_user),
):
    policy = db.get(FleetPolicy, 1)

    if policy is None:
        policy = FleetPolicy(id=1)
        db.add(policy)
        db.commit()
        db.refresh(policy)

    return policy

@app.get(
    "/admin/incidents",
    response_model=list[IncidentResponse],
)
def list_admin_incidents(
    db: Session = Depends(get_db),
    _admin: User = Depends(get_admin_user),
):
    statement = select(Incident).order_by(Incident.created_at.desc())
    return db.scalars(statement).all()


@app.patch(
    "/admin/incidents/{incident_id}/resolve",
    response_model=IncidentResponse,
)
def resolve_admin_incident(
    incident_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(get_admin_user),
):
    incident = db.get(Incident, incident_id)

    if incident is None:
        raise HTTPException(status_code=404, detail="Incident not found.")

    incident.status = "Resolved"
    incident.resolved_at = datetime.now(timezone.utc)

    db.commit()
    db.refresh(incident)
    return incident

@app.put("/admin/fleet-policy", response_model=FleetPolicyResponse)
def save_fleet_policy(
    policy_data: FleetPolicyUpdate,
    db: Session = Depends(get_db),
    _admin: User = Depends(get_admin_user),
):
    policy = db.get(FleetPolicy, 1)

    if policy is None:
        policy = FleetPolicy(id=1)
        db.add(policy)

    policy.max_temp_drift = policy_data.max_temp_drift
    policy.battery_alarm_percent = policy_data.battery_alarm_percent
    policy.max_detour_radius_km = policy_data.max_detour_radius_km
    policy.auto_sms = policy_data.auto_sms

    db.commit()
    db.refresh(policy)
    return policy

@app.post(
    "/admin/broadcast-alerts",
    response_model=BroadcastAlertResponse,
    status_code=201,
)
def create_admin_broadcast(
    alert_data: BroadcastAlertCreate,
    db: Session = Depends(get_db),
    admin: User = Depends(get_admin_user),
):
    alert = BroadcastAlert(
        message=alert_data.message,
        created_by_user_id=admin.id,
    )
    db.add(alert)
    db.commit()
    db.refresh(alert)
    return alert


@app.get(
    "/admin/broadcast-alerts",
    response_model=list[BroadcastAlertResponse],
)
def list_admin_broadcasts(
    db: Session = Depends(get_db),
    _admin: User = Depends(get_admin_user),
):
    statement = (
        select(BroadcastAlert)
        .order_by(BroadcastAlert.created_at.desc())
    )

    return db.scalars(statement).all()


@app.post(
    "/shipments/{shipment_code}/recalculate-route",
    response_model=RouteRecalculationResponse,
)
async def recalculate_shipment_route(
    shipment_code: str,
    request: RouteRecalculationRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    shipment = db.scalar(
        select(Shipment).where(
            Shipment.shipment_code == shipment_code
        )
    )

    if shipment is None:
        raise HTTPException(
            status_code=404,
            detail="Shipment not found.",
        )

    verify_shipment_access(shipment, current_user)

    if not shipment.origin_location or not shipment.destination_location:
        raise HTTPException(
            status_code=400,
            detail="Shipment origin or destination is missing.",
        )

    origin = ", ".join(
        value for value in [
            shipment.origin_location,
            shipment.origin_taluk,
            shipment.origin_district,
            "Karnataka",
            "India",
        ] if value
    )

    destination = ", ".join(
        value for value in [
            shipment.destination_location,
            shipment.destination_taluk,
            shipment.destination_district,
            "Karnataka",
            "India",
        ] if value
    )

    headers = {
        "User-Agent": "CryoNexusAI/1.0 (route recovery)"
    }

    try:
        async with httpx.AsyncClient(
            timeout=25.0,
            headers=headers,
        ) as client:

            async def geocode(location):
                response = await client.get(
                    "https://nominatim.openstreetmap.org/search",
                    params={
                        "q": location,
                        "format": "jsonv2",
                        "limit": 1,
                    },
                )

                response.raise_for_status()
                results = response.json()

                if not results:
                    return None

                return (
                    float(results[0]["lon"]),
                    float(results[0]["lat"]),
                )

            origin_coordinates = await geocode(origin)

            await asyncio.sleep(1)

            destination_coordinates = await geocode(destination)

            if not origin_coordinates or not destination_coordinates:
                raise HTTPException(
                    status_code=404,
                    detail="Could not locate the shipment route endpoints.",
                )

            route_url = (
                "https://router.project-osrm.org/route/v1/driving/"
                f"{origin_coordinates[0]},{origin_coordinates[1]};"
                f"{destination_coordinates[0]},{destination_coordinates[1]}"
            )

            route_response = await client.get(
                route_url,
                params={
                    "alternatives": "true",
                    "overview": "full",
                    "geometries": "geojson",
                    "steps": "false",
                },
            )

            route_response.raise_for_status()
            route_data = route_response.json()

            routes = route_data.get("routes", [])

            if route_data.get("code") != "Ok" or not routes:
                raise HTTPException(
                    status_code=404,
                    detail="OSRM could not calculate a road route.",
                )

            original_route = routes[0]

            original_distance = round(
                original_route["distance"] / 1000,
                2,
            )

            original_duration = round(
                original_route["duration"] / 60,
                2,
            )

            policy = db.get(FleetPolicy, 1)

            maximum_allowed = (
                policy.max_detour_radius_km
                if policy is not None
                else 50.0
            )

            original_geometry = (
                original_route.get("geometry", {}).get("coordinates", [])
            )

            def route_signature(coordinates):
                if not coordinates:
                    return ()

                sample_count = min(10, len(coordinates))

                indexes = [
                    round(
                        index * (len(coordinates) - 1)
                        / max(sample_count - 1, 1)
                    )
                    for index in range(sample_count)
                ]

                return tuple(
                    (
                        round(coordinates[index][0], 4),
                        round(coordinates[index][1], 4),
                    )
                    for index in indexes
                )

            original_signature = route_signature(original_geometry)

            alternative_routes = []

            for route in routes[1:]:
                geometry = (
                    route.get("geometry", {}).get("coordinates", [])
                )

                if not geometry:
                    continue

                if route_signature(geometry) != original_signature:
                    alternative_routes.append(route)

            if not alternative_routes:
                return {
                    "shipment_code": shipment.shipment_code,
                    "status": "unavailable",
                    "original_distance_km": original_distance,
                    "alternative_distance_km": None,
                    "detour_distance_km": None,
                    "original_duration_minutes": original_duration,
                    "alternative_duration_minutes": None,
                    "blocked_road_avoided": None,
                    "distance_source": "OpenStreetMap / OSRM",
                    "traffic_included": False,
                    "maximum_allowed_detour_km": maximum_allowed,
                    "detour_permitted": None,
                    "message": (
                        "OSRM did not return a distinct alternative route. "
                        "No replacement route has been confirmed."
                    ),
                }

            alternative_route = min(
                alternative_routes,
                key=lambda item: item["distance"],
            )

            alternative_distance = round(
                alternative_route["distance"] / 1000,
                2,
            )

            alternative_duration = round(
                alternative_route["duration"] / 60,
                2,
            )

            detour_distance = round(
    max(0.0, alternative_distance - original_distance),
    2,
)



            policy = db.get(FleetPolicy, 1)

            maximum_allowed = (
                policy.max_detour_radius_km
                if policy is not None
                else 50.0
            )

            detour_permitted = detour_distance <= maximum_allowed

            return {
                "shipment_code": shipment.shipment_code,
                "status": "avoidance_unverified",
                "original_distance_km": original_distance,
                "alternative_distance_km": alternative_distance,
                "detour_distance_km": detour_distance,
                "original_duration_minutes": original_duration,
                "alternative_duration_minutes": alternative_duration,
                "blocked_road_avoided": None,
                "distance_source": "OpenStreetMap / OSRM",
                "traffic_included": False,
                "maximum_allowed_detour_km": maximum_allowed,
                "detour_permitted": detour_permitted,
                "message": (
                    "A distinct alternative road route was returned. "
                    f"The reported blocked section is "
                    f"{request.blocked_road_start} to "
                    f"{request.blocked_road_end}. OSRM does not confirm "
                    "that this route avoids that specific closure. "
                    "Verify the road section before dispatch."
                ),
            }

    except HTTPException:
        raise

    except httpx.HTTPError:
        raise HTTPException(
            status_code=503,
            detail="The external road-routing service is temporarily unavailable.",
        )

    except (KeyError, IndexError, TypeError, ValueError) as exc:
        print("ROUTE RECALCULATION ERROR:", repr(exc), flush=True)

        raise HTTPException(
            status_code=503,
            detail="The road-routing service returned an invalid route response.",
        )
