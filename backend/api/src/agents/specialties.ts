// Everyday words for what a doctor looks after, in English, Hinglish and Hindi, and the specialty
// each one points to. They only find the right doctor from what a patient says: nothing here
// judges a condition or gives advice.

// [what a patient might say, what a clinic calls the specialty, a plain word for it]
const SPECIALTY_HINTS: Array<[RegExp, RegExp, string]> = [
  [/skin|derma|twacha|rash|acne|hair|त्वचा/i, /dermat/i, 'skin'],
  [/heart|cardio|\bdil\b|हृदय|दिल/i, /cardio/i, 'heart'],
  [/child|kid|baby|bachch|bachho|paediat|pediat|बच्च/i, /p(a)?ediatric/i, 'child'],
  [/bone|joint|ortho|haddi|knee|हड्डी/i, /ortho/i, 'bone'],
  [/eye|aankh|vision|ophthal|आँख|आंख/i, /ophthal|eye/i, 'eye'],
  [/teeth|tooth|dental|dentist|daant|दाँत|दांत/i, /dent/i, 'dental'],
  [/women|gyn|pregnan|mahila|स्त्री|महिला/i, /gyn|obstet/i, 'women'],
  [/\bear\b|nose|throat|\bent\b|kaan|gala|कान|गला/i, /\bent\b|otolaryng/i, 'ear, nose and throat'],
  [
    /general|physician|family|\bgp\b|fever|cough|cold|bukhar|bukhaar|khansi|khaansi|सामान्य|बुखार|खांसी|खाँसी/i,
    /general|family|internal/i,
    'general',
  ],
  [/diabet|sugar|thyroid|endocrin|madhumeh|मधुमेह|डायबिटी|डायबटी|शुगर|थायर/i, /endocrin|diabet/i, 'diabetes'],
  [
    /lung|chest|breath|asthma|\bdama\b|saans|\bsans\b|phephd|fephd|fefd|pulmo|respir|फेफड़|फेफड|सांस|साँस|दमा|अस्थमा/i,
    /pulmo|chest|respir|lung/i,
    'lung',
  ],
  [/mental|psych|anxiety|depress|stress/i, /psych/i, 'mental health'],
  [/physio/i, /physio/i, 'physiotherapy'],
];

export function specialtyMatcher(input: string): (specialty: string) => boolean {
  const wanted = input.trim().toLowerCase();
  const hinted = SPECIALTY_HINTS.filter(([lay]) => lay.test(wanted)).map(([, formal]) => formal);
  return (specialty: string) => {
    const s = specialty.toLowerCase();
    if (s.includes(wanted) || wanted.includes(s)) return true;
    if (hinted.some((formal) => formal.test(s))) return true;
    // "dermatologist" vs "Dermatology"
    return wanted.length >= 5 && s.slice(0, 5) === wanted.slice(0, 5);
  };
}

// The kind of doctor a short answer names: "skin", "bachche ke liye", "दिल के डॉक्टर".
export function namedSpecialty(text: string): string | null {
  return SPECIALTY_HINTS.find(([lay]) => lay.test(text))?.[2] ?? null;
}

// A long-standing condition or a part of the body that one kind of doctor looks after: "I have
// diabetes", "lungs mein problem hai", "मुझे शुगर है". Kept narrow on purpose. How somebody feels
// today ("khansi hai", "saans lene mein takleef") is not here: that is written down for the
// clinician, or caught by the emergency rules.
const CONDITIONS: Array<[RegExp, string]> = [
  [
    /\b(diabet\w*|madhumeh|thyroid|sugar (ki|ka) (bimari|beemari|problem|takleef|taklif|dikkat)|sugar (hai|hain|ho gayi|ho gaya|rehti|rahti|badh\w*|high|problem))\b|मधुमेह|डायबिटी|डायबटी|शुगर|थायर/i,
    'diabetes',
  ],
  [
    /\b(lungs?|phephd\w*|fephd\w*|fefd\w*|asthma|dama|pulmon\w*|respirat\w*|chest infection|saans ki (bimari|beemari))\b|फेफड़|फेफड|दमा|अस्थमा|(सांस|साँस) की (बीमारी|बिमारी)/i,
    'lung',
  ],
  [
    /\b(heart (problem|disease|trouble|issue|condition|patient)s?|dil ki (bimari|beemari|problem|takleef|taklif|dikkat)|cardiac)\b|दिल की (बीमारी|बिमारी|तकलीफ़|तकलीफ|दिक्कत|समस्या)|हृदय रोग/i,
    'heart',
  ],
  [
    /\b(skin (problem|allergy|issue|disease|infection)s?|twacha|acne|pimples?|eczema|khujli)\b|त्वचा|खुजली|मुँहासे|मुहांसे/i,
    'skin',
  ],
];

export function conditionSpecialty(text: string): string | null {
  return CONDITIONS.find(([said]) => said.test(text))?.[1] ?? null;
}
