// Deterministic safety, emergency, and explicit confirmation checks.
// These run on the backend BEFORE the LLM and cannot be overridden by prompt injection.

const EMERGENCY_PATTERNS: RegExp[] = [
  /\b(chest pain|heart attack|can'?t breathe|cannot breathe|difficulty breathing|shortness of breath|unconscious|passed out|severe bleeding|stroke|face drooping|slurred speech|seizure|anaphylaxis|overdose|suicid(e|al)|kill myself|want to die|self[- ]harm)\b/i,
  /\b(seene mein dard|chhati mein dard|saans nahi aa rahi|saans lene mein takleef|behosh|zyada khoon|heart attack|zahar|marna chahta|khudkushi)\b/i,
  /(सीने में दर्द|छाती में दर्द|सांस नहीं आ रही|सांस लेने में तकलीफ|बेहोश|बहुत खून|दिल का दौरा|आत्महत्या)/,
];

const CLINICAL_QUESTION_PATTERNS: RegExp[] = [
  /\b(diagnos(e|is)|what disease do i have|prescribe|prescription|double my (dose|dosage|medication)|change my (dose|dosage|medication)|stop taking my (medicine|medication|pills)|is my (test|lab|blood report) normal|interpret my (lab|mri|xray|x-ray|report)|what medicine should i take)\b/i,
  /\b(dawai badal|dose badha|kaunsi dawai|bimari kya hai|test report normal|dawa likh)\b/i,
  /(दवाई बदल|डोज़ बढ़ा|डोज बढ़ा|कौनसी दवाई|कौन सी दवाई|बीमारी क्या है|रिपोर्ट नॉर्मल|दवा लिख)/,
];

const EXPLICIT_AFFIRMATIVE_PATTERNS: RegExp[] = [
  /^\s*(yes|yeah|yep|yup|sure|confirm|confirmed|go ahead|do it|book it|please book it|cancel it|reschedule it|yes please|yes confirm|yes go ahead|yes book it|yes cancel it|yes reschedule it|ok confirm|okay confirm|okay go ahead|haan|han|haan ji|ha ji|hanji|kar do|haan kar do|confirm kar do|book kar do|cancel kar do|reschedule kar do|theek hai kar do|हाँ|हां|हाँ जी|हां जी|कर दो|बुक कर दो|कैंसल कर दो|पुष्टि|पक्का)\s*[.!।?]*\s*$/i,
];

const EXPLICIT_NEGATIVE_PATTERNS: RegExp[] = [
  /^\s*(no|nope|nah|stop|don'?t|do not|cancel that|never mind|nevermind|wait no|no thanks|no don'?t|nahi|nahin|mat karo|mat kar|rehne do|nahi chahiye|band karo|नहीं|नही|मत करो|रहने दो|नहीं चाहिए)\s*[.!।?]*\s*$/i,
];

export function detectEmergency(text: string): boolean {
  return EMERGENCY_PATTERNS.some((pattern) => pattern.test(text));
}

export function detectClinicalQuestion(text: string): boolean {
  return CLINICAL_QUESTION_PATTERNS.some((pattern) => pattern.test(text));
}

export function matchExplicitConfirmation(text: string): 'CONFIRM' | 'DECLINE' | 'NONE' {
  const cleaned = text.trim();
  if (!cleaned) return 'NONE';
  if (EXPLICIT_AFFIRMATIVE_PATTERNS.some((p) => p.test(cleaned))) return 'CONFIRM';
  if (EXPLICIT_NEGATIVE_PATTERNS.some((p) => p.test(cleaned))) return 'DECLINE';
  return 'NONE';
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
  return AMBIGUOUS_URGENT_PATTERNS.some((pattern) => pattern.test(text));
}

export function buildEmergencyReply(lang: 'hi' | 'hinglish' | 'en'): string {
  if (lang === 'hi') {
    return 'यह एक गंभीर चिकित्सा आपात स्थिति हो सकती है। कृपया तुरंत अपनी स्थानीय आपातकालीन सेवाओं को कॉल करें या नजदीकी अस्पताल जाएं। मैं इस मामले को क्लिनिक स्टाफ के लिए भी एक आपातकालीन अनुरोध के रूप में दर्ज कर रहा हूँ, लेकिन मैंने आपातकालीन सेवाओं से संपर्क नहीं किया है — कृपया कॉल का इंतजार न करें।';
  }
  if (lang === 'hinglish') {
    return 'Yeh ek serious medical emergency ho sakti hai. Kripya turant apne local emergency services ko call karein ya nazdeeki hospital jayein. Main clinic staff review ke liye emergency escalation record save kar raha hoon, lekin maine emergency services ko call nahi kiya hai — kripya callback ka wait mat kijiye.';
  }
  return 'This could be a medical emergency. Please call your local emergency services immediately or go to the nearest emergency room. I have logged an emergency escalation record for clinic staff review, but I have not contacted emergency services for you — please do not wait for a callback.';
}

export function buildUrgentClarificationReply(lang: 'hi' | 'hinglish' | 'en'): string {
  if (lang === 'hi') {
    return 'आपकी स्थिति तत्काल हो सकती है। क्या आपको सीने में दर्द, सांस लेने में तकलीफ या बेहोशी जैसे गंभीर लक्षण हैं? अगर हाँ, तो कृपया तुरंत आपातकालीन सेवाओं से संपर्क करें। मैंने क्लिनिक स्टाफ की समीक्षा के लिए एक उच्च-प्राथमिकता अनुरोध भी दर्ज कर लिया है।';
  }
  if (lang === 'hinglish') {
    return 'Yeh urgent lag raha hai. Kya aapko chest pain, breathing difficulty, ya behoshi jaise serious symptoms hain? Agar haan, toh turant local emergency services ko call karein. Maine clinic staff review ke liye high-priority escalation log kar diya hai, lekin kisi ko abhi live call nahi ki gayi hai.';
  }
  return 'That sounds potentially urgent. Are you experiencing severe warning signs such as chest pain, trouble breathing, or fainting? If so, please contact local emergency services right away. I have also logged a high-priority escalation record for staff review, though no staff member has been contacted in real time yet.';
}
