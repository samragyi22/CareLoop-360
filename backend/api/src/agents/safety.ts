// Deterministic safety, emergency, and explicit confirmation checks.
// These run on the backend BEFORE the LLM and cannot be overridden by prompt injection.

const EMERGENCY_PATTERNS: RegExp[] = [
  /\b(chest pains?|pain in (my|the|his|her) chest|chest (hurts|is hurting|tightness)|heart attack|(can'?t|cannot|can not|couldn'?t|unable to|not able to|hard to|struggling to) breathe|(difficulty|trouble) breathing|shortness of breath|unconscious|passed out|severe bleeding|stroke|face drooping|slurred speech|seizure|anaphylaxis|overdose|suicid(e|al)|kill myself|want to die|self[- ]harm)\b/i,
  /\b(seene mein dard|chhati mein dard|saans nahi aa rahi|saans lene mein takleef|behosh|zyada khoon|heart attack|zahar|marna chahta|khudkushi)\b/i,
  /(बेहोश|बहुत खून|दिल का दौरा|हार्ट अटैक|आत्महत्या|मरना चाहत)/,
  // Mixed scripts and spellings: "मुझे chest में pain है", "saans lene me problem".
  /(सीने|छाती|चेस्ट|chest|seene|chhati) (में|मे|mein|me|main) (बहुत |तेज |तेज़ |bahut |tez )*(दर्द|पेन|pain|dard)/i,
  /(सांस|saans|sans|breathing) (नहीं|नही|nahi|nahin|(लेने )?(में|मे)|(lene )?(mein|me)) ?(आ|ले|aa|le|तकलीफ|दिक्कत|परेशानी|प्रॉब्लम|problem|taklee?f|dikkat|difficulty)/i,
];

const CLINICAL_QUESTION_PATTERNS: RegExp[] = [
  /\b(diagnos(e|is)|what disease do i have|prescribe|prescription|double my (dose|dosage|medication)|change my (dose|dosage|medication)|stop taking my (medicine|medication|pills)|is my (test|lab|blood report) normal|interpret my (lab|mri|xray|x-ray|report)|what medicine should i take)\b/i,
  /\b(dawai badal|dose badha|kaunsi dawai|bimari kya hai|test report normal|dawa likh)\b/i,
  /(दवाई बदल|डोज़ बढ़ा|डोज बढ़ा|कौनसी दवाई|कौन सी दवाई|बीमारी क्या है|रिपोर्ट नॉर्मल|दवा लिख)/,
];

// Speech-to-text adds punctuation and curly quotes ("Yes, book it."), so compare on plain words.
function normalizeSpeech(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/\u0901/g, '\u0902') // हाँ and हां are the same word
    .replace(/[^\p{L}\p{M}\p{N}'\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Transcripts freely mix scripts ("book कर दो", "बुक kar do"), so spell every word one way.
const LATIN_WORDS: Record<string, string> = {
  हां: 'haan', हा: 'haan', हांजी: 'haan ji', जी: 'ji', यस: 'yes', येस: 'yes', ओके: 'ok',
  बिल्कुल: 'bilkul', बिलकुल: 'bilkul', कर: 'kar', करो: 'karo', दो: 'do', दीजिए: 'dijiye',
  दीजिये: 'dijiye', दें: 'dijiye', बुक: 'book', कैंसल: 'cancel', कैंसिल: 'cancel', कैन्सल: 'cancel',
  रद्द: 'cancel', रीशेड्यूल: 'reschedule', रिशेड्यूल: 'reschedule', कन्फर्म: 'confirm',
  कंफर्म: 'confirm', कन्फ़र्म: 'confirm', पुष्टि: 'confirm', पक्का: 'pakka', ठीक: 'theek', है: 'hai',
  इसे: 'ise', इसको: 'ise', प्लीज: 'please', प्लीज़: 'please', कृपया: 'please', धन्यवाद: 'thanks',
  नहीं: 'nahi', नही: 'nahi', नो: 'no', मत: 'mat', रहने: 'rehne', चाहिए: 'chahiye', चाहिये: 'chahiye',
  बंद: 'band', समझ: 'samajh', गया: 'gaya', गई: 'gayi', गयी: 'gayi', आ: 'aa', आया: 'aaya',
  बस: 'bas', कुछ: 'kuch', और: 'aur', मैं: 'main', ही: 'hi', हूं: 'hoon', हूँ: 'hoon',
  बोल: 'bol', रहा: 'raha', रही: 'rahi', गलत: 'galat', नंबर: 'number', कोई: 'koi', सवाल: 'sawal',
  इतना: 'itna', सुनाओ: 'sunao', सुनाइए: 'sunaiye', सुनाइये: 'sunaiye', बोलो: 'bolo',
  बोलिए: 'boliye', बोलिये: 'boliye', बताइए: 'bataiye', बताइये: 'bataiye', बताओ: 'batao',
  पढ़ो: 'padho', पढ़िए: 'padhiye', अभी: 'abhi', बाद: 'baad', में: 'mein', ज़रूर: 'zaroor',
  जरूर: 'zaroor', मुझे: 'mujhe', समझा: 'samjha', समझी: 'samjhi', गए: 'gaye', गये: 'gaye', लिया: 'liya',
  आई: 'aayi', आयी: 'aayi', अच्छा: 'achha', ओह: 'oh', सब: 'sab', बात: 'baat', संदेश: 'sandesh',
  हेलो: 'hello', हैलो: 'hello', हलो: 'hello', नमस्ते: 'namaste',
  // common romanized variants
  han: 'haan', ha: 'haan', haanji: 'haan ji', hanji: 'haan ji', nahin: 'nahi', thik: 'theek',
  dijie: 'dijiye', isko: 'ise', okay: 'ok', kripya: 'please', accha: 'achha', acha: 'achha', hm: 'hmm',
  samajha: 'samjha', samajhi: 'samjhi',
};
const LATIN_BY_WORD = new Map(
  Object.entries(LATIN_WORDS).map(([word, latin]) => [normalizeSpeech(word), latin])
);

function toLatinWords(text: string): string {
  return normalizeSpeech(text)
    .split(' ')
    .map((word) => LATIN_BY_WORD.get(word) ?? word)
    .join(' ');
}

export type ConfirmableAction = 'BOOK' | 'RESCHEDULE' | 'CANCEL';

const YES_PHRASES = [
  'yes', 'yeah', 'yep', 'yup', 'sure', 'confirm', 'confirmed', 'confirm it', 'correct',
  "that's correct", 'that is correct', "that's right", 'that is right', 'go ahead', 'do it',
  'haan', 'bilkul', 'pakka', 'kar do', 'kar dijiye', 'confirm kar do', 'confirm kar dijiye',
];

// Naming the action is a yes only when it is the action being confirmed.
const ACTION_PHRASES: Record<ConfirmableAction, string[]> = {
  BOOK: ['book it', 'book that', 'book the appointment', 'book kar do', 'book kar dijiye'],
  RESCHEDULE: [
    'reschedule it', 'reschedule that', 'reschedule the appointment', 'reschedule kar do',
    'reschedule kar dijiye',
  ],
  CANCEL: [
    'cancel it', 'cancel that', 'cancel the appointment', 'cancel kar do', 'cancel kar dijiye',
  ],
};

const NO_PHRASES = [
  'no', 'nope', 'nah', 'stop', "don't", 'do not', "don't do it", 'do not do it', "don't book it",
  "don't cancel it", 'never mind', 'nevermind', 'wait', 'nahi', 'mat karo', 'mat kar',
  'book mat karo', 'cancel mat karo', 'rehne do', 'nahi chahiye', 'band karo',
];

// Polite or hesitant words that carry no decision on their own.
const FILLER_PHRASES = [
  'please', 'ok', 'thanks', 'thank you', 'ji', 'ise', 'theek hai', 'um', 'uh', 'oh', 'ah', 'hmm', 'achha',
];

// True when the whole utterance is made of the given phrases plus filler, with at least one real
// phrase. Anything extra ("yes, but change the time") is not an explicit answer.
function consistsOf(text: string, phrases: string[]): boolean {
  const known = [...phrases, ...FILLER_PHRASES].sort((a, b) => b.length - a.length);
  let rest = text;
  let matched = false;
  while (rest) {
    const next = known.find((p) => rest === p || rest.startsWith(`${p} `));
    if (!next) return false;
    if (phrases.includes(next)) matched = true;
    rest = rest.slice(next.length).trimStart();
  }
  return matched;
}

export function detectEmergency(text: string): boolean {
  const normalized = normalizeSpeech(text);
  return EMERGENCY_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function detectClinicalQuestion(text: string): boolean {
  return CLINICAL_QUESTION_PATTERNS.some((pattern) => pattern.test(text));
}

// Words after a yes or no that mean the patient is asking for something different.
const CHANGES_THE_REQUEST =
  /\b(but|lekin|magar|par|instead|change|different|another|other|rather|actually|except|make it|badal\w*|doosra|dusra|koi aur|later|baad|today|tomorrow|aaj|kal|parso|mon\w*|tue\w*|wed\w*|thu\w*|fri\w*|sat\w*|sun\w*|morning|evening|afternoon|subah|shaam|dopahar|doctor|dr)\b|\d/;

function leadingPhrase(text: string, phrases: string[]): string | null {
  const ordered = [...phrases].sort((a, b) => b.length - a.length);
  return ordered.find((p) => text === p || text.startsWith(`${p} `)) ?? null;
}

export function matchExplicitConfirmation(
  text: string,
  action: ConfirmableAction
): 'CONFIRM' | 'DECLINE' | 'NONE' {
  const cleaned = toLatinWords(text);
  if (!cleaned) return 'NONE';
  const yes = [...YES_PHRASES, ...ACTION_PHRASES[action]];
  // "Cancel it" in reply to a booking or reschedule question means "do not go ahead".
  const no = action === 'CANCEL' ? NO_PHRASES : [...NO_PHRASES, ...ACTION_PHRASES.CANCEL];
  if (consistsOf(cleaned, yes)) return 'CONFIRM';
  if (consistsOf(cleaned, no)) return 'DECLINE';

  // Speech recognition often tacks stray words onto a clear answer ("Yes. Look at"). A leading
  // yes or no still counts, as long as nothing after it changes what was asked for.
  const lead = leadingPhrase(cleaned, no) ?? leadingPhrase(cleaned, yes);
  if (!lead) return 'NONE';
  const rest = cleaned.slice(lead.length).trim();
  if (rest.split(' ').length > 6 || CHANGES_THE_REQUEST.test(rest) || NO_ANYWHERE.test(rest)) return 'NONE';
  return no.includes(lead) ? 'DECLINE' : 'CONFIRM';
}

// A plain yes or no, for questions that are not about a booking ("Am I speaking with Asha?").
export function matchYesNo(text: string): 'YES' | 'NO' | 'NONE' {
  const cleaned = toLatinWords(text);
  if (!cleaned) return 'NONE';
  if (consistsOf(cleaned, [...YES_PHRASES, ...SPEAKING_PHRASES])) return 'YES';
  if (consistsOf(cleaned, [...NO_PHRASES, 'wrong number', 'galat number'])) return 'NO';
  return 'NONE';
}

// Looser than matchYesNo, for a spoken offer: "haan sunaiye", "yes please go ahead", "not now".
const YES_LEAD = /^(yes|yeah|yep|yup|sure|ok|haan|ji|theek|speaking|please|bilkul|zaroor)\b/;
const YES_VERBS =
  /\b(sunao|sunaiye|suna do|suna dijiye|bolo|boliye|bataiye|batao|padho|padhiye|read it|read them|go on|go ahead|tell me)\b/;
const NO_ANYWHERE = /\b(no|nope|nah|nahi|not|mat|later|baad mein|abhi nahi|wrong|galat)\b/;

export function leansYesNo(text: string): 'YES' | 'NO' | 'NONE' {
  const exact = matchYesNo(text);
  if (exact !== 'NONE') return exact;
  const cleaned = toLatinWords(text);
  if (!cleaned) return 'NONE';
  if (NO_ANYWHERE.test(cleaned)) return 'NO';
  if (YES_LEAD.test(cleaned) || YES_VERBS.test(cleaned)) return 'YES';
  return 'NONE';
}

const SPEAKING_PHRASES = [
  'speaking', 'this is me', "it's me", 'it is me', 'main hi hoon', 'main bol raha hoon',
  'main bol rahi hoon', 'bol raha hoon', 'bol rahi hoon', 'ji haan', 'haan ji',
];

const UNDERSTOOD_PHRASES = [
  ...YES_PHRASES, 'understood', 'i understood', 'i understand', 'got it', 'i got it', 'clear',
  "that's clear", "it's clear", 'it is clear', 'everything is clear', 'all clear', 'fine', 'alright', 'all right', 'samajh gaya', 'samajh gayi',
  'samajh aa gaya', 'samajh aa gayi', 'samajh gaya hoon', 'samajh gayi hoon', 'theek hai',
  'ok', 'no questions', 'no question', 'koi sawal nahi', 'nothing else',
];

const REPEAT_PATTERN =
  /\b(repeat|again|once more|one more time|say that again|didn'?t (hear|catch)|could ?n'?t hear|pardon|dobara|dubara|phir se|fir se|ek baar aur|wapas bolo|suna nahi|sunai nahi)\b|(दोबारा|दुबारा|फिर से|एक बार और|सुनाई नहीं|सुना नहीं)/i;

const NOTHING_MORE_PHRASES = [
  ...NO_PHRASES, 'nothing', 'nothing else', 'no thanks', 'no thank you', "that's all",
  'that is all', "that's it", 'that is it', 'bas', 'bas itna hi', 'aur kuch nahi', 'kuch nahi',
  'all good', 'nothing more',
];

// People rarely say just "understood": "Yeah, I understand that", "No, no, I got it", "nahi, mujhe
// samajh mein aa gaya". Every word has to be a plain one. Anything more ("I understand I should
// stop it") goes to the clinic, because wrongly recording a medical message as understood is the
// worse mistake.
const SAYS_UNDERSTOOD =
  /\b(understand|understood|clear|got (it|that)|samajh (mein )?(aa )?(gaya|gayi|gaye|liya|aaya|aayi)|samjha|samjhi)\b/;
// "No understand", "nahi samjha", "samajh mein nahi aaya": the opposite, however plain the words.
const SAYS_NOT_UNDERSTOOD =
  /\b(no|not|nahi|never|don'?t|didn'?t|can'?t|cannot|couldn'?t|did not|do not) (really |quite |fully |kuch |bilkul )?(understand|understood|clear|samajh|samjha|samjhi)\b|\bsamajh (mein )?(kuch )?nahi\b|\b(samjha|samjhi|clear) nahi\b|\bconfus/;
const PLAIN_WORDS = new Set(
  (
    "yes yeah yep yup sure ok oh ah hmm um uh no nope nah i we i've have that that's it it's is this the message all " +
    'everything so and now very well good right fine alright clear clearly completely thanks thank you ' +
    'please sir madam understand understood got haan ji bilkul theek hai hoon main maine mujhe sab ' +
    'baat sandesh samajh mein gaya gayi gaye aa aaya aayi liya samjha samjhi nahi achha'
  ).split(' ')
);

function plainlyUnderstood(text: string, cleaned: string): boolean {
  return (
    !text.includes('?') && SAYS_UNDERSTOOD.test(cleaned) && cleaned.split(' ').every((w) => PLAIN_WORDS.has(w))
  );
}

const ASKS_SOMETHING =
  /\b(what|when|where|which|why|how|who|whom|whose|can|could|should|shall|may|is|are|do|does|did|will|would|kya|kab|kahan|kaise|kyun|kyon|kitna|kitni|kitne|kaun|kis|kaunsa)\b/;
const ONLY_A_GREETING = /^(hello|helo|hi|hey|namaste|namaskar|ji)( (hello|helo|hi|hey|ji))*$/;

// Too little to act on: "Hello?", a stray word or two, a yes that trails off ("Yeah. Add...").
// Worth asking once more before a clinician is sent it as the patient's question.
export function isTooBriefToJudge(text: string): boolean {
  const cleaned = toLatinWords(text);
  if (!cleaned || ONLY_A_GREETING.test(cleaned)) return true;
  return cleaned.split(' ').length <= 2 && !ASKS_SOMETHING.test(cleaned) && !NO_ANYWHERE.test(cleaned);
}

// How a patient answers "did you understand that?".
export function matchComprehension(text: string): 'UNDERSTOOD' | 'REPEAT' | 'UNCLEAR' | 'OTHER' {
  if (REPEAT_PATTERN.test(text)) return 'REPEAT';
  const cleaned = toLatinWords(text);
  if (!cleaned) return 'OTHER';
  if (SAYS_NOT_UNDERSTOOD.test(cleaned)) return 'UNCLEAR';
  if (consistsOf(cleaned, UNDERSTOOD_PHRASES) || plainlyUnderstood(text, cleaned)) return 'UNDERSTOOD';
  if (
    consistsOf(cleaned, [...NO_PHRASES, "i don't understand", 'i did not understand', 'not clear',
      'samajh nahi aaya', 'samajh nahi aayi', 'nahi samjha', 'nahi samjhi', 'confused'])
  ) {
    return 'UNCLEAR';
  }
  return 'OTHER';
}

export function saysNothingMore(text: string): boolean {
  const cleaned = toLatinWords(text);
  return Boolean(cleaned) && consistsOf(cleaned, NOTHING_MORE_PHRASES);
}

// Speech-to-text sometimes writes a short English or Hindi reply in another script entirely.
export function isUnreadableTranscript(text: string): boolean {
  return !/[\p{Script=Latin}\p{Script=Devanagari}\p{N}]/u.test(text);
}

export function detectLanguageHint(text: string): 'hi' | 'hinglish' | 'en' {
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (
    /\b(mujhe|mera|meri|mere|chahiye|karna|karo|hai|hain|hoon|kya|kab|kahan|kal|aaj|subah|shaam|dawai|dard|bukhar|batao|bataiye|dikhao|samay|baaje|baje|haan|nahi|kripya|namaste|poochhna|bimar|baare|mein)\b/i.test(
      text
    )
  ) {
    return 'hinglish';
  }
  return 'en';
}

const AMBIGUOUS_URGENT_PATTERNS: RegExp[] = [
  /\b(severe pain|unbearable pain|getting worse fast|high fever|dizzy|fainting|can'?t keep fluids|feeling really bad|something is very wrong|urgent help|emergency)\b/i,
  /\b(bahut tez dard|tez bukhar|chakkar aa rahe|tabiyat bahut kharab|turant madad|urgent hai)\b/i,
  /(बहुत तेज दर्द|तेज़ दर्द|तेज बुखार|चक्कर आ रहे|तबीयत बहुत खराब|तुरंत मदद)/,
];

export function detectUrgentAmbiguous(text: string): boolean {
  const normalized = normalizeSpeech(text);
  return AMBIGUOUS_URGENT_PATTERNS.some((pattern) => pattern.test(normalized));
}

type ReplyLanguage = 'hi' | 'hinglish' | 'en';

// `logged` must reflect whether the escalation was really saved: never tell a patient that staff
// can see their emergency when the record failed to save.
export function buildEmergencyReply(lang: ReplyLanguage, logged: boolean): string {
  if (lang === 'hi') {
    return (
      'यह एक गंभीर चिकित्सा आपात स्थिति हो सकती है। कृपया तुरंत अपनी स्थानीय आपातकालीन सेवाओं को कॉल करें या नजदीकी अस्पताल जाएं। ' +
      (logged
        ? 'मैंने क्लिनिक स्टाफ के लिए एक आपातकालीन अनुरोध दर्ज कर दिया है, लेकिन मैंने आपातकालीन सेवाओं से संपर्क नहीं किया है — कृपया कॉल का इंतजार न करें।'
        : 'मैं क्लिनिक स्टाफ के लिए अनुरोध दर्ज नहीं कर पाया, और मैंने आपातकालीन सेवाओं से संपर्क नहीं किया है — कृपया अभी खुद कॉल करें।')
    );
  }
  if (lang === 'hinglish') {
    return (
      'Yeh ek serious medical emergency ho sakti hai. Kripya turant apne local emergency services ko call karein ya nazdeeki hospital jayein. ' +
      (logged
        ? 'Maine clinic staff review ke liye emergency escalation record save kar diya hai, lekin maine emergency services ko call nahi kiya hai — kripya callback ka wait mat kijiye.'
        : 'Main clinic staff ke liye record save nahi kar paya, aur maine emergency services ko call nahi kiya hai — kripya abhi khud call karein.')
    );
  }
  return (
    'This could be a medical emergency. Please call your local emergency services immediately or go to the nearest emergency room. ' +
    (logged
      ? 'I have logged an emergency escalation record for clinic staff review, but I have not contacted emergency services for you — please do not wait for a callback.'
      : 'I was not able to log this for clinic staff, and I have not contacted emergency services for you — please call them yourself now.')
  );
}

export function buildUrgentClarificationReply(lang: ReplyLanguage, logged: boolean): string {
  if (lang === 'hi') {
    return (
      'आपकी स्थिति तत्काल हो सकती है। क्या आपको सीने में दर्द, सांस लेने में तकलीफ या बेहोशी जैसे गंभीर लक्षण हैं? अगर हाँ, तो कृपया तुरंत आपातकालीन सेवाओं से संपर्क करें। ' +
      (logged
        ? 'मैंने क्लिनिक स्टाफ की समीक्षा के लिए एक उच्च-प्राथमिकता अनुरोध भी दर्ज कर लिया है।'
        : 'मैं क्लिनिक स्टाफ के लिए अनुरोध दर्ज नहीं कर पाया, इसलिए कृपया सीधे क्लिनिक को कॉल करें।')
    );
  }
  if (lang === 'hinglish') {
    return (
      'Yeh urgent lag raha hai. Kya aapko chest pain, breathing difficulty, ya behoshi jaise serious symptoms hain? Agar haan, toh turant local emergency services ko call karein. ' +
      (logged
        ? 'Maine clinic staff review ke liye high-priority escalation log kar diya hai, lekin kisi ko abhi live call nahi ki gayi hai.'
        : 'Main clinic staff ke liye request save nahi kar paya, isliye kripya seedha clinic ko call karein.')
    );
  }
  return (
    'That sounds potentially urgent. Are you experiencing severe warning signs such as chest pain, trouble breathing, or fainting? If so, please contact local emergency services right away. ' +
    (logged
      ? 'I have also logged a high-priority escalation record for staff review, though no staff member has been contacted in real time yet.'
      : 'I was not able to log this for clinic staff, so please call the clinic directly.')
  );
}
