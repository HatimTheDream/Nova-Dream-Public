import { useLayoutEffect } from 'react';
import type { VoiceController } from './voice-controller';
import { bindFeedback } from './interaction-feedback';
import './interaction-feedback.css';

export function FeedbackSession({ deviceId, voice }: { deviceId: string; voice: VoiceController }) {
  useLayoutEffect(() => bindFeedback(deviceId, () =>
    !['idle', 'error', 'ended'].includes(voice.getSnapshot().phase), voice.subscribe), [deviceId, voice]);
  return null;
}
