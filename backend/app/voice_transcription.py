import logging
from pathlib import Path
from threading import Lock

import av
from huggingface_hub.errors import HfHubHTTPError, LocalEntryNotFoundError


logger = logging.getLogger(__name__)
MODEL_NAME = "tiny"
CPU_THREADS = 4
SUPPORTED_LANGUAGES = {"en", "hi", "kn", "ta", "te"}

_model = None
_model_lock = Lock()
_transcription_lock = Lock()


class InvalidAudioError(ValueError):
    pass


class TranscriptionModelUnavailable(RuntimeError):
    pass


def validate_audio_file(audio_path: Path) -> None:
    try:
        with av.open(str(audio_path)) as container:
            if not any(stream.type == "audio" for stream in container.streams):
                raise InvalidAudioError("The uploaded file contains no audio stream.")
    except (av.error.FFmpegError, OSError, ValueError) as exc:
        if isinstance(exc, InvalidAudioError):
            raise
        raise InvalidAudioError("The uploaded audio could not be decoded.") from exc


def _get_model():
    global _model

    if _model is None:
        with _model_lock:
            if _model is None:
                try:
                    from faster_whisper import WhisperModel

                    _model = WhisperModel(
                        MODEL_NAME,
                        device="cpu",
                        compute_type="int8",
                        cpu_threads=CPU_THREADS,
                        num_workers=1,
                    )
                except (
                    HfHubHTTPError,
                    LocalEntryNotFoundError,
                    ImportError,
                    OSError,
                    RuntimeError,
                ) as exc:
                    logger.exception("Could not load the local speech model.")
                    raise TranscriptionModelUnavailable(
                        "The local speech model could not be loaded."
                    ) from exc

    return _model


def transcribe_audio(
    audio_path: Path,
    language: str | None = None,
) -> dict[str, str | float]:
    if language is not None and language not in SUPPORTED_LANGUAGES:
        raise ValueError("Unsupported transcription language.")

    validate_audio_file(audio_path)
    model = _get_model()

    try:
        with _transcription_lock:
            segments, info = model.transcribe(
                str(audio_path),
                language=language,
                beam_size=1,
                vad_filter=True,
                condition_on_previous_text=False,
            )
            text = " ".join(
                segment.text.strip()
                for segment in segments
                if segment.text.strip()
            )
    except (av.error.FFmpegError, EOFError, OSError, ValueError) as exc:
        raise InvalidAudioError("The uploaded audio could not be transcribed.") from exc

    return {
        "text": text.strip(),
        "detected_language": info.language,
        "language_probability": info.language_probability,
    }
