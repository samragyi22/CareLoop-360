// Understands how a patient picks one of the times just offered: "10:30", "ten thirty",
// "साढ़े दस बजे", "the second one". Deliberately small: anything it cannot read goes to the model.
import type { CompactSlot } from './types';

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12,
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, chhah: 6, che: 6,
  saat: 7, sat: 7, aath: 8, aat: 8, nau: 9, das: 10, dus: 10, gyarah: 11, gyara: 11, barah: 12,
  bara: 12,
  एक: 1, दो: 2, तीन: 3, चार: 4, पांच: 5, पाँच: 5, छह: 6, छः: 6, सात: 7, आठ: 8, नौ: 9, दस: 10,
  ग्यारह: 11, बारह: 12,
};
const MINUTE_WORDS: Record<string, number> = {
  fifteen: 15, thirty: 30, 'forty five': 45, 'forty-five': 45, pandrah: 15, tees: 30, pachaas: 50,
  paintalis: 45, पंद्रह: 15, तीस: 30, पैंतालीस: 45,
};
const HOUR = Object.keys(NUMBER_WORDS).join('|');

const ORDINALS: Array<[RegExp, number]> = [
  [/\b(first|1st|pehla|pehli|pehle|pahla|pahli)\b|पहला|पहली|पहले/i, 0],
  [/\b(second|2nd|doosra|doosri|dusra|dusri)\b|दूसरा|दूसरी/i, 1],
  [/\b(third|3rd|teesra|teesri|tisra|tisri)\b|तीसरा|तीसरी/i, 2],
  [/\b(last|aakhri|akhri|aakhiri)\b|आख़िरी|आखिरी/i, -1],
];

const DAY_WORDS =
  /\b(today|tomorrow|day after|mon(day)?|tue(s|sday)?|wed(nesday)?|thu(rs|rsday)?|fri(day)?|sat(urday)?|sun(day)?|next week|aaj|kal|parso|parson|somvar|somwar|mangalvar|mangalwar|budhvar|budhwar|guruvar|guruwar|shukravar|shukrawar|shanivar|shaniwar|ravivar|raviwar|itvaar|itwar|agle|another day|other day|koi aur din)\b|आज|कल|परसों|सोमवार|मंगलवार|बुधवार|गुरुवार|शुक्रवार|शनिवार|रविवार|इतवार|अगले/i;

export function mentionsAnotherDay(text: string): boolean {
  return DAY_WORDS.test(text);
}

interface SpokenTime {
  hour: number;
  minute: number;
  meridiem: 'am' | 'pm' | null;
}

function readMeridiem(text: string): 'am' | 'pm' | null {
  if (/\b(a\.?m\.?|morning|subah|savere)\b|सुबह|सवेरे/i.test(text)) return 'am';
  if (/\b(p\.?m\.?|afternoon|evening|night|dopahar|shaam|sham|raat)\b|दोपहर|शाम|रात/i.test(text)) {
    return 'pm';
  }
  return null;
}

function readSpokenTime(raw: string): SpokenTime | null {
  const text = raw.toLowerCase().replace(/[,]/g, ' ');
  const meridiem = readMeridiem(text);

  // 10:30, 10.30, 1030, "10 30"
  const digits =
    /\b([01]?\d|2[0-3])\s*[:.]\s*([0-5]\d)\b/.exec(text) ??
    /\b([01]?\d|2[0-3])\s+([0-5]\d)\b/.exec(text) ??
    /\b(0?[1-9]|1[0-2])([0-5]\d)\b/.exec(text);
  if (digits) return { hour: Number(digits[1]), minute: Number(digits[2]), meridiem };

  // Hindi fractions: साढ़े दस (10:30), सवा दस (10:15), पौने दस (9:45), डेढ़ (1:30), ढाई (2:30)
  if (/\b(dedh|derh)\b|डेढ़/.test(text)) return { hour: 1, minute: 30, meridiem };
  if (/\b(dhai|dhaai|adhai)\b|ढाई/.test(text)) return { hour: 2, minute: 30, meridiem };
  const fraction = new RegExp(
    `(saade|sade|sadhe|sava|sawa|paune|pone|साढ़े|साढे|सवा|पौने)\\s+(\\d{1,2}|${HOUR})`
  ).exec(text);
  if (fraction) {
    const hour = NUMBER_WORDS[fraction[2]] ?? Number(fraction[2]);
    const kind = fraction[1];
    if (/^(sav|saw|सवा)/.test(kind)) return { hour, minute: 15, meridiem };
    if (/^(pau|pon|पौने)/.test(kind)) return { hour: hour - 1 || 12, minute: 45, meridiem };
    return { hour, minute: 30, meridiem };
  }

  const halfPast = new RegExp(`half past (\\d{1,2}|${HOUR})`).exec(text);
  if (halfPast) {
    return { hour: NUMBER_WORDS[halfPast[1]] ?? Number(halfPast[1]), minute: 30, meridiem };
  }

  // "ten thirty", "10 baje", "दस बजे", "at 10", "10 am"
  const worded = new RegExp(
    `(?:^|\\s)(\\d{1,2}|${HOUR})(?:\\s+(${Object.keys(MINUTE_WORDS).join('|')}))?\\s*(?:baje|बजे|o'?clock|a\\.?m\\.?|p\\.?m\\.?|wala|wali|वाला|वाली|$)`
  ).exec(text);
  if (worded) {
    const hour = NUMBER_WORDS[worded[1]] ?? Number(worded[1]);
    if (hour >= 0 && hour <= 23) {
      return { hour, minute: worded[2] ? MINUTE_WORDS[worded[2]] : 0, meridiem };
    }
  }
  return null;
}

function toClock(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

// The offered slot the patient means, or null when the words do not clearly point at one.
export function pickOfferedSlot(
  text: string,
  slots: CompactSlot[],
  offeredTimes: string[]
): CompactSlot | null {
  if (slots.length === 0) return null;
  const byTime = (clock: string) => slots.find((s) => s.displayTime === clock) ?? null;

  const spoken = readSpokenTime(text);
  if (spoken) {
    const { hour, minute, meridiem } = spoken;
    const candidates: string[] = [];
    if (hour > 12 || meridiem === null) candidates.push(toClock(hour, minute));
    if (hour <= 12) {
      const base = hour % 12;
      if (meridiem !== 'pm') candidates.push(toClock(base, minute));
      if (meridiem !== 'am') candidates.push(toClock(base + 12, minute));
    }
    const matches = [...new Set(candidates)].map(byTime).filter((s): s is CompactSlot => s !== null);
    if (matches.length === 1) return matches[0];
    // "10" could be morning or night: prefer whichever was actually read out.
    const spokenMatch = matches.find((s) => offeredTimes.includes(s.displayTime));
    if (spokenMatch) return spokenMatch;
    return matches[0] ?? null;
  }

  for (const [pattern, index] of ORDINALS) {
    if (pattern.test(text)) {
      const clock = index === -1 ? offeredTimes[offeredTimes.length - 1] : offeredTimes[index];
      return clock ? byTime(clock) : null;
    }
  }
  return null;
}
