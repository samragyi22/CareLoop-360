// The Hindi + English voice reads digits in Hindi and says "10:00" as separate zeros, even inside an
// English sentence. Writing dates, times and numbers out before synthesis makes them clear.

const ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven',
  'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const IRREGULAR_ORDINALS: Record<string, string> = {
  one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth',
  twelve: 'twelfth',
};
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
  'November', 'December',
];
const HINDI_MONTHS = [
  'जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर',
  'दिसंबर',
];
// 0 to 59: every hour, minute and day of the month.
const HINDI_NUMBERS = (
  'शून्य एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस ' +
  'बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस ' +
  'पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस चालीस इकतालीस बयालीस तैंतालीस चौवालीस पैंतालीस छियालीस ' +
  'सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ'
).split(' ');
const MONTH_PATTERN =
  '(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';

const ISO_DATE = /\b\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/g;
const LONG_NUMBER = /\+?\d(?:[\s-]?\d){6,}/g;
const TIME = /\b([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(?:\s*([ap])(?:\.\s?m\.|\s?m\b))?/gi;

function cardinal(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '');
  if (n < 1000) {
    return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${cardinal(n % 100)}` : ''}`;
  }
  return `${cardinal(Math.floor(n / 1000))} thousand${n % 1000 ? ` ${cardinal(n % 1000)}` : ''}`;
}

function ordinal(n: number): string {
  const words = cardinal(n);
  const start = Math.max(words.lastIndexOf('-'), words.lastIndexOf(' ')) + 1;
  const last = words.slice(start);
  const suffixed =
    IRREGULAR_ORDINALS[last] ?? (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`);
  return words.slice(0, start) + suffixed;
}

const spellDigits = (text: string) =>
  text
    .replace(/\D/g, '')
    .split('')
    .map((d) => ONES[Number(d)])
    .join(' ');

function englishTime(hourText: string, minuteText: string, meridiem?: string): string {
  const hour = Number(hourText);
  const minute = Number(minuteText);
  // Slots use two-digit 24-hour times ("09:30", "14:00"), which makes the half of the day clear.
  const half =
    meridiem?.toLowerCase() ?? (hour >= 12 ? 'p' : hourText.length === 2 ? 'a' : undefined);
  const minutes = minute === 0 ? '' : minute < 10 ? ` oh ${ONES[minute]}` : ` ${cardinal(minute)}`;
  return `${cardinal(hour % 12 || 12)}${minutes}${half ? ` ${half.toUpperCase()} M` : ''}`;
}

function speakEnglish(text: string): string {
  return text
    .replace(ISO_DATE, (_, m, d) => `${MONTHS[Number(m) - 1]} ${Number(d)}`)
    .replace(LONG_NUMBER, spellDigits)
    .replace(TIME, (match, h, m, half, offset: number, whole: string) =>
      // "10:30 baje" already says o'clock.
      /^\s*baje\b/i.test(whole.slice(offset + match.length))
        ? englishTime(String(Number(h) % 12 || 12), m).replace(/ [AP] M$/, '')
        : englishTime(h, m, half)
    )
    .replace(/\b(\d{1,2})\s*([ap])(?:\.\s?m\.|\s?m\b)/gi, (_, h, half) => englishTime(h, '00', half))
    .replace(
      new RegExp(`\\b${MONTH_PATTERN}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'g'),
      (_, month: string, d) =>
        `${MONTHS.find((name) => name.startsWith(month.slice(0, 3)))} ${ordinal(Number(d))}`
    )
    .replace(/\b(\d{1,3})(?:st|nd|rd|th)\b/gi, (_, n) => ordinal(Number(n)))
    .replace(/(?:₹|\bRs\.?)\s*(\d{1,6})\b/gi, (_, n) => `${cardinal(Number(n))} rupees`)
    .replace(/\b20(\d{2})\b/g, (match, yy) =>
      Number(yy) >= 10 ? `twenty ${cardinal(Number(yy))}` : cardinal(Number(match))
    )
    .replace(/\b(\d{1,4})\.(\d{1,2})\b/g, (_, a, b) => `${cardinal(Number(a))} point ${spellDigits(b)}`)
    .replace(/\b\d{1,6}\b/g, (n) => cardinal(Number(n)));
}

export function hindiPartOfDay(hour: number): string {
  if (hour >= 4 && hour < 12) return 'सुबह';
  if (hour >= 12 && hour < 16) return 'दोपहर';
  if (hour >= 16 && hour < 20) return 'शाम';
  return 'रात';
}

function hindiTime(hour: number, minute: number): string {
  const h = hour % 12 || 12;
  return minute === 0 ? `${h} बजे` : `${h} बजकर ${minute} मिनट`;
}

function speakHindi(text: string): string {
  return text
    .replace(ISO_DATE, (_, m, d) => `${Number(d)} ${HINDI_MONTHS[Number(m) - 1]}`)
    .replace(LONG_NUMBER, (n) => n.replace(/\D/g, '').split('').map((d) => HINDI_NUMBERS[Number(d)]).join(' '))
    .replace(new RegExp(`${TIME.source}(?:\\s*बजे)?`, 'gi'), (_, h, m, half) => {
      if (!half) return hindiTime(Number(h), Number(m));
      const hour = (Number(h) % 12) + (half.toLowerCase() === 'p' ? 12 : 0);
      return `${hindiPartOfDay(hour)} ${hindiTime(hour, Number(m))}`;
    })
    .replace(/(?<![\d.,])\d{1,2}(?![\d.,]\d|\d)/g, (n) => HINDI_NUMBERS[Number(n)] ?? n);
}

export function toSpeakable(text: string): string {
  return /[\u0900-\u097F]/.test(text) ? speakHindi(text) : speakEnglish(text);
}

export function formatDateTime(date: Date, timeZone: string): string {
  const day = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(date);
  const time = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
  return `${day} at ${time}`;
}

export function formatHindiDateTime(date: Date, timeZone: string): string {
  const day = new Intl.DateTimeFormat('hi-IN', {
    timeZone,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    numberingSystem: 'latn',
  }).format(date);
  const [hour, minute] = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(date)
    .split(':')
    .map(Number);
  return `${day}, ${hindiPartOfDay(hour)} ${hindiTime(hour, minute)}`;
}
