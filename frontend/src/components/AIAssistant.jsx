
import { useEffect, useRef, useState } from "react";
import {
  Bot,
  LoaderCircle,
  Send,
  Sparkles,
  Square,
  User,
  Volume2,
} from "lucide-react";
import { askAI } from "../api";
import { LANGUAGES } from "../data/translations";
import VoiceDictationControl from "./VoiceDictationControl";

function detectLanguageFromText(text) {
  if (/[\u0C80-\u0CFF]/.test(text)) return "kn";
  if (/[\u0B80-\u0BFF]/.test(text)) return "ta";
  if (/[\u0C00-\u0C7F]/.test(text)) return "te";
  if (/[\u0900-\u097F]/.test(text)) return "hi";
  return null;
}

function getErrorMessage(error, fallback) {
  const detail = error.response?.data?.detail;
  return typeof detail === "string" ? detail : fallback;
}

export default function AIAssistant({ language = "en" }) {
  const [messages, setMessages] = useState([
    {
      id: 0,
      role: "assistant",
      content:
        "Hello! I'm CryoNexus AI. Ask me about cold-chain logistics, shipment recovery, temperature management, or operational best practices.",
    },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [voiceProcessing, setVoiceProcessing] = useState(false);
  const [responseLanguageChoice, setResponseLanguageChoice] = useState("auto");
  const [voiceNotice, setVoiceNotice] = useState("");
  const [speakingMessageId, setSpeakingMessageId] = useState(null);
  const nextMessageIdRef = useRef(1);

  const selectedLanguage =
    LANGUAGES.find((item) => item.code === language) || LANGUAGES[0];

  useEffect(() => () => window.speechSynthesis?.cancel(), []);

  function addMessage(message) {
    const id = nextMessageIdRef.current++;
    setMessages((previous) => [...previous, { ...message, id }]);
    return id;
  }

  function stopSpeaking() {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMessageId(null);
  }

  function speakResponse(text, messageId, responseLanguage) {
    if (
      !("speechSynthesis" in window) ||
      typeof SpeechSynthesisUtterance === "undefined"
    ) {
      setError("Text-to-speech is not supported in this browser.");
      return;
    }

    const speech = window.speechSynthesis;
    speech.cancel();

    const responseLanguageInfo =
      LANGUAGES.find((item) => item.code === responseLanguage) || selectedLanguage;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = responseLanguageInfo.speech || "en-IN";
    utterance.rate = 0.95;

    const voices = speech.getVoices();
    const languagePrefix = responseLanguageInfo.code.toLowerCase();
    const matchingVoice =
      voices.find(
        (voice) =>
          voice.lang.toLowerCase() === utterance.lang.toLowerCase()
      ) ||
      voices.find((voice) =>
        voice.lang.toLowerCase().startsWith(languagePrefix)
      );

    if (matchingVoice) {
      utterance.voice = matchingVoice;
      setVoiceNotice("");
    } else {
      setVoiceNotice(
        `No installed ${responseLanguageInfo.label} voice was found; using the browser's default voice.`
      );
    }

    utterance.onstart = () => setSpeakingMessageId(messageId);
    utterance.onend = () => setSpeakingMessageId(null);
    utterance.onerror = (event) => {
      setSpeakingMessageId(null);
      if (event.error !== "canceled" && event.error !== "interrupted") {
        setError("Speech playback could not be completed.");
      }
    };

    speech.speak(utterance);
  }

  async function sendToAssistant(
    message,
    { speak = false, responseLanguage = language } = {}
  ) {
    setError("");
    setLoading(true);

    try {
      const result = await askAI(message, 256, responseLanguage);
      const response =
        typeof result.response === "string" ? result.response.trim() : "";

      if (!response) {
        throw new Error("The AI Assistant returned an empty response.");
      }

      const responseId = addMessage({
        role: "assistant",
        content: response,
        language: responseLanguage,
      });

      if (speak) {
        speakResponse(response, responseId, responseLanguage);
      }
    } catch (requestError) {
      setError(
        getErrorMessage(
          requestError,
          requestError.message ||
            "Unable to connect to CryoNexus AI. Please try again."
        )
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleSend(event) {
    event.preventDefault();

    const message = input.trim();

    if (!message || loading || voiceProcessing) return;

    setInput("");
    setError("");
    addMessage({ role: "user", content: message });
    await sendToAssistant(message, {
      responseLanguage:
  responseLanguageChoice === "auto"
    ? detectLanguageFromText(message) || language
    : responseLanguageChoice,
    });
  }

  function handleVoiceTranscription({
    text,
    detectedLanguage,
    requestedLanguage,
  }) {
    const transcript = text.trim();
    if (!transcript) return;

    setError("");
    setVoiceNotice("");
    const spokenLanguage =
  requestedLanguage && requestedLanguage !== "auto"
    ? requestedLanguage
    : detectedLanguage;

const supportedSpokenLanguage = LANGUAGES.find(
  (item) => item.code === spokenLanguage
)?.code;
    const replyLanguage =
      responseLanguageChoice === "auto"
        ? supportedSpokenLanguage || language
        : responseLanguageChoice;

    if (responseLanguageChoice === "auto" && !supportedSpokenLanguage) {
      setVoiceNotice(
        `Speech language could not be matched to a supported language; responding in ${selectedLanguage.label}.`
      );
    }

    addMessage({
      role: "user",
      content: transcript,
      voiceLanguage: detectedLanguage || requestedLanguage,
    });
    void sendToAssistant(transcript, {
      speak: true,
      responseLanguage: replyLanguage,
    });
  }

  return (
    <div className="w-full space-y-6">
      <div className="flex items-center gap-3">
        <div className="rounded-xl bg-cyan-500/10 p-3">
          <Sparkles className="h-6 w-6 text-cyan-500" />
        </div>

        <div>
          <h2 className="text-xl font-bold">CryoNexus AI Assistant</h2>
          <p className="text-sm text-gray-500">
             GenAI powered by Qwen and knowledge retrieval
          </p>
        </div>
      </div>

      <div className="flex min-h-[420px] flex-col rounded-2xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900">
        <div className="flex items-center gap-3 border-b border-gray-200 p-4 dark:border-gray-700">
          <Bot className="h-5 w-5 text-cyan-500" />
          <div>
            <p className="font-semibold">AI Conversation</p>
            <p className="text-xs text-gray-500">
              Ask questions about cold-chain operations
            </p>
            <p className="text-xs text-gray-500">
              Interface language: {selectedLanguage.label}
            </p>
          </div>
          <label className="ml-auto flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
            AI response language
            <select
              value={responseLanguageChoice}
              onChange={(event) => setResponseLanguageChoice(event.target.value)}
              className="rounded-lg border border-gray-200 bg-white px-2 py-1.5 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
            >
              <option value="auto">Match spoken language</option>
              {LANGUAGES.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {messages.map((message, index) => (
            <div
              key={message.id ?? index}
              className={`flex gap-3 ${
                message.role === "user" ? "justify-end" : "justify-start"
              }`}
            >
              {message.role === "assistant" && (
                <div className="h-8 w-8 shrink-0 rounded-full bg-cyan-500/10 p-2">
                  <Bot className="h-4 w-4 text-cyan-500" />
                </div>
              )}

              <div
                className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-6 ${
                  message.role === "user"
                    ? "bg-cyan-600 text-white"
                    : "bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-100"
                }`}
              >
                {message.content}
              </div>

              {message.role === "assistant" && message.id !== 0 && (
                <button
                  type="button"
                  onClick={() =>
                    speakingMessageId === message.id
                      ? stopSpeaking()
                      : speakResponse(
                          message.content,
                          message.id,
                          message.language || language
                        )
                  }
                  className="self-end rounded-lg p-2 text-gray-500 hover:bg-gray-200 dark:hover:bg-gray-700"
                  aria-label={
                    speakingMessageId === message.id
                      ? "Stop speech playback"
                      : "Read AI response aloud"
                  }
                  title={
                    speakingMessageId === message.id
                      ? "Stop speaking"
                      : "Read aloud"
                  }
                >
                  {speakingMessageId === message.id ? (
                    <Square className="h-4 w-4" />
                  ) : (
                    <Volume2 className="h-4 w-4" />
                  )}
                </button>
              )}

              {message.role === "user" && (
                <div className="flex flex-col items-center gap-1">
                  {message.voiceLanguage && (
                    <span className="text-[10px] text-gray-500">
                      Voice · {LANGUAGES.find((item) => item.code === message.voiceLanguage)?.label || message.voiceLanguage}
                    </span>
                  )}
                  <div className="h-8 w-8 shrink-0 rounded-full bg-gray-200 p-2 dark:bg-gray-700">
                    <User className="h-4 w-4" />
                  </div>
                </div>
              )}
            </div>
          ))}

          {loading && (
            <div className="flex items-center gap-3 text-sm text-gray-500">
              <LoaderCircle className="h-5 w-5 animate-spin text-cyan-500" />
              CryoNexus AI is thinking...
            </div>
          )}

        </div>
      </div>

        {voiceNotice && (
          <p className="text-xs text-gray-500" role="status">
            {voiceNotice}
          </p>
        )}

        {error && (
          <p className="px-4 pb-2 text-sm text-red-500">{error}</p>
        )}

        <div className="border-t border-gray-200 p-4 dark:border-gray-700">
          <VoiceDictationControl
            disabled={loading}
            voiceLabel="Voice input"
            onStatusChange={setVoiceProcessing}
            onTranscription={handleVoiceTranscription}
          />
        </div>

        <form
          onSubmit={handleSend}
          className="flex gap-2 border-t border-gray-200 p-4 dark:border-gray-700"
        >
          <textarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                handleSend(event);
              }
            }}
            placeholder="Ask CryoNexus AI a question..."
            rows={2}
            disabled={loading || voiceProcessing}
            className="min-w-0 flex-1 resize-none rounded-xl border border-gray-300 bg-transparent px-4 py-3 text-sm outline-none focus:border-cyan-500 dark:border-gray-600"
          />

          <button
            type="submit"
            disabled={loading || voiceProcessing || !input.trim()}
            className="self-end rounded-xl bg-cyan-600 p-3 text-white transition hover:bg-cyan-700 disabled:cursor-not-allowed disabled:opacity-50"
            title="Send message"
          >
            <Send className="h-5 w-5" />
          </button>
        </form>
      </div>
  );
}
