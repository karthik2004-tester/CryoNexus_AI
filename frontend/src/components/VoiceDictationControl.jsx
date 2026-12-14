import { useEffect, useId, useRef, useState } from "react";
import { LoaderCircle, Mic, Square } from "lucide-react";
import { transcribeVoice } from "../api";
import { LANGUAGES } from "../data/translations";

function getErrorMessage(error) {
  const detail = error.response?.data?.detail;
  return typeof detail === "string"
    ? detail
    : "Voice transcription is unavailable. Please try again.";
}

export default function VoiceDictationControl({
  onTranscription,
  onStatusChange,
  disabled = false,
  voiceLabel = "Voice Dictate",
}) {
  const [inputLanguage, setInputLanguage] = useState("auto");
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const languageSelectId = useId();
  const mediaRecorderRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const audioChunksRef = useRef([]);

  useEffect(() => () => {
    const recorder = mediaRecorderRef.current;
    if (recorder?.state === "recording") {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.stop();
    }

    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  function setVoiceStatus(recording, transcribing) {
    setIsRecording(recording);
    setIsTranscribing(transcribing);
    onStatusChange?.(recording || transcribing);
  }

  async function startRecording() {
    setError("");
    setNotice("");

    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setError("Audio recording is not supported in this browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];

      const supportedTypes = [
        "audio/webm;codecs=opus",
        "audio/ogg;codecs=opus",
        "audio/mp4",
      ];
      const mimeType =
        typeof MediaRecorder.isTypeSupported === "function"
          ? supportedTypes.find((type) => MediaRecorder.isTypeSupported(type))
          : undefined;
      const recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined
      );
      const requestedLanguage = inputLanguage;

      recorder.ondataavailable = (event) => {
        if (event.data?.size) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onerror = () => {
        stream.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;
        setVoiceStatus(false, false);
        setError("Audio recording failed. Check microphone access and try again.");
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;
        setVoiceStatus(false, true);

        const audioBlob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || mimeType || "audio/webm",
        });
        audioChunksRef.current = [];

        if (!audioBlob.size) {
          setVoiceStatus(false, false);
          setError("No audio was recorded. Try speaking after recording starts.");
          return;
        }

        try {
          const transcription = await transcribeVoice(
            audioBlob,
            requestedLanguage
          );
          const text =
            typeof transcription.text === "string"
              ? transcription.text.trim()
              : "";

          if (!text) {
            setError("No speech was detected. Try recording again.");
            return;
          }

          const detectedLanguage = transcription.detected_language || "";
          const detectedLanguageLabel =
            LANGUAGES.find((item) => item.code === detectedLanguage)?.label ||
            detectedLanguage;
          setNotice(`Transcribed${detectedLanguageLabel ? ` · ${detectedLanguageLabel}` : ""}`);
          onTranscription({
            text,
            detectedLanguage,
            requestedLanguage:
              requestedLanguage === "auto" ? "" : requestedLanguage,
          });
        } catch (transcriptionError) {
          setError(getErrorMessage(transcriptionError));
        } finally {
          setVoiceStatus(false, false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(1000);
      setVoiceStatus(true, false);
    } catch (recordingError) {
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;

      if (
        recordingError.name === "NotAllowedError" ||
        recordingError.name === "PermissionDeniedError" ||
        recordingError.name === "SecurityError"
      ) {
        setError("Microphone access was denied. Allow microphone access and try again.");
      } else if (recordingError.name === "NotFoundError") {
        setError("No microphone was found on this device.");
      } else {
        setError("Could not start microphone recording. Please try again.");
      }
    }
  }

  function stopRecording() {
    if (mediaRecorderRef.current?.state === "recording") {
      mediaRecorderRef.current.stop();
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor={languageSelectId}>
        Speech input language
      </label>
      <select
        id={languageSelectId}
        value={inputLanguage}
        onChange={(event) => setInputLanguage(event.target.value)}
        disabled={isRecording || isTranscribing || disabled}
        className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
      >
        <option value="auto">Detect language</option>
        {LANGUAGES.map((item) => (
          <option key={item.code} value={item.code}>
            {item.label}
          </option>
        ))}
      </select>

      <button
        type="button"
        onClick={isRecording ? stopRecording : startRecording}
        disabled={disabled || isTranscribing}
        aria-label={isRecording ? "Stop voice recording" : voiceLabel}
        className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
          isRecording
            ? "bg-rose-600 text-white animate-pulse"
            : "border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-900/40 dark:text-blue-300"
        }`}
      >
        {isTranscribing ? (
          <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
        ) : isRecording ? (
          <Square className="h-3.5 w-3.5" />
        ) : (
          <Mic className="h-3.5 w-3.5" />
        )}
        {isTranscribing
          ? "Transcribing..."
          : isRecording
          ? "Stop recording"
          : voiceLabel}
      </button>

      {notice && !error && (
        <span className="text-xs text-emerald-700 dark:text-emerald-300" role="status">
          {notice}
        </span>
      )}
      {error && (
        <span className="text-xs text-rose-600 dark:text-rose-400" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
