export type LocalDictation = {
  start(
    onText: (finalText: string) => void,
    onEnd: (error?: string) => void,
    preview?: { onAudio: () => void; onWords: (caption: string) => void }
  ): void;
  stop(): void;
  abort(): void;
};

// Opt in only when the browser exposes both parts of the local speech API.
type Recognizer = {
  lang: string;
  processLocally: boolean;
  continuous: boolean;
  interimResults: boolean;
  onresult: (event: SpeechRecognitionEvent) => void;
  onerror: (event: SpeechRecognitionErrorEvent) => void;
  onaudiostart: () => void;
  onspeechstart: () => void;
  onspeechend: () => void;
  onend: () => void;
  start(): void;
  stop(): void;
  abort(): void;
};
type Recognition = {
  new (): Recognizer;
  available(options: { langs: string[]; processLocally: true }): Promise<string>;
};

/** Probe an already installed language. Only an explicit start opens the mic. */
export async function localDictation(language = navigator.language, signal?: AbortSignal): Promise<LocalDictation | undefined> {
  const browser = globalThis as { SpeechRecognition?: Recognition; webkitSpeechRecognition?: Recognition };
  const Engine = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  if (!Engine?.available || signal?.aborted) return;
  try {
    const mic = new Engine();
    if (!('processLocally' in mic)) return;
    mic.processLocally = true;
    mic.lang = language;
    mic.continuous = mic.interimResults = false;
    if (mic.processLocally !== true) return;
    // A stalled availability probe must never open the mic much later.
    const ready = Engine.available({ langs: [language], processLocally: true });
    let timer: ReturnType<typeof setTimeout>;
    let cancel!: () => void;
    const timeout = new Promise<undefined>(resolve => {
      cancel = () => resolve(undefined);
      timer = setTimeout(cancel, 5000);
      signal?.addEventListener('abort', cancel, { once: true });
    });
    const state = await Promise.race([ready, timeout]).finally(() => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    });
    if (state === 'available' && !signal?.aborted) return oneTurn(mic);
  } catch {
    // Missing support or a blocked permissions policy keeps voice input off.
    return;
  }
}

function oneTurn(mic: Recognizer): LocalDictation {
  let phase: 'ready' | 'listening' | 'stopping' | 'closed' = 'ready';
  let timer: ReturnType<typeof setTimeout>;
  let silence: ReturnType<typeof setTimeout>;
  let ended: ((error?: string) => void) | undefined;
  let words = '';

  function release() {
    try {
      mic.abort();
    } catch {
      /* Already stopped. */
    }
  }

  function close(error?: string, discard = false) {
    if (phase === 'closed') return;
    const active = phase !== 'ready';
    phase = 'closed';
    clearTimeout(timer);
    clearTimeout(silence);
    if (active && (error || discard)) release();
    if (!discard) ended?.(error);
  }

  function stop() {
    if (phase !== 'listening') return;
    phase = 'stopping';
    clearTimeout(timer);
    clearTimeout(silence);
    // Allow the last final result, but never wait indefinitely for onend.
    timer = setTimeout(() => close('Dictation did not finish.'), 2500);
    try {
      mic.stop();
    } catch {
      close('Dictation stopped.');
    }
  }

  return {
    start(onText, onEnd, preview) {
      if (phase !== 'ready') return;
      ended = onEnd;
      if (mic.processLocally !== true) return close('On-device dictation is unavailable.');
      phase = 'listening';
      mic.onaudiostart = () => {
        // Permission may arrive after the user has already left this turn.
        if (phase !== 'listening') return release();
        preview?.onAudio();
        silence = setTimeout(stop, 7000);
      };
      mic.onspeechstart = () => clearTimeout(silence);
      mic.onresult = (event) => {
        if (phase === 'closed') return;
        const results = Array.from(event.results);
        // Interim captions can change. Only a final transcript may enter the draft.
        preview?.onWords(results.map((result) => result[0].transcript.trim()).join(' '));
        const text = results
          .filter((result) => result.isFinal)
          .map((result) => result[0].transcript.trim())
          .join(' ');
        if (text && text !== words) {
          words = text;
          try {
            onText(text);
          } catch {
            close('The spoken text could not be kept.');
          }
        }
      };
      mic.onspeechend = stop;
      mic.onend = () => close(words ? undefined : 'No speech was recognized.');
      mic.onerror = (event) =>
        close(
          event.error === 'not-allowed' || event.error === 'service-not-allowed'
            ? 'Microphone access was denied.'
            : 'On-device dictation stopped.'
        );
      timer = setTimeout(stop, 45000);
      try {
        mic.interimResults = !!preview;
        mic.start();
      } catch {
        close('On-device dictation could not start.');
      }
    },
    stop,
    abort: () => close(undefined, true),
  };
}
