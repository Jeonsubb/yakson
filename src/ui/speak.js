// Reads a result aloud, for whoever finds the screen too small. Only voices that live on the device are used:
// some browsers offer better ones that send the text to a server, and what is said here is about someone's medicines.

import { lang } from './i18n.js';

const synth = typeof speechSynthesis === 'undefined' ? null : speechSynthesis;
// Apple devices list joke voices ("Bad News", "Bubbles") before the ones that read well
const GOOD = /samantha|daniel|karen|moira|yuna|유나|microsoft|google/i;
const voiceFor = (code) => (synth ? synth.getVoices().filter((v) => v.localService && v.lang.toLowerCase().startsWith(code)) : [])
  .sort((a, b) => GOOD.test(b.name) - GOOD.test(a.name) || b.default - a.default)[0];

export const canSpeak = () => Boolean(voiceFor(lang()));
export const speaking = () => Boolean(synth && synth.speaking);

/** Calls back when the list of voices arrives, which browsers fill in late. */
export function whenVoicesChange(callback) { if (synth) synth.addEventListener('voiceschanged', callback); }

export function hush() { if (synth) synth.cancel(); }

/** @param {string[]} sentences read one after the other, so that they stay short enough for every browser */
export function speak(sentences, onEnd = () => {}) {
  hush();
  const voice = voiceFor(lang());
  if (!voice) return;
  sentences.filter(Boolean).forEach((text, i, all) => {
    // an English voice cannot say the Korean brand names that stand in brackets behind the ingredient
    const u = new SpeechSynthesisUtterance(lang() === 'en' ? text.replace(/\s*\([^()]*[가-힣][^()]*\)/g, '') : text);
    u.voice = voice; u.lang = voice.lang; u.rate = 0.92;
    if (i === all.length - 1) { u.onend = onEnd; u.onerror = onEnd; }
    synth.speak(u);
  });
}
