// Everything CareLoop says without asking the model: confirmations, lookups read back from the
// database, and the scripts for clinic calls. Written out in English, Hindi and Hinglish so a reply
// is fast, costs no model request, and can never state something the database did not return.
import { formatDateTime, formatHindiDateTime, hindiPartOfDay } from '../voice/speakable';
import { localDate } from './conversationState';
import type {
  CompactAppointment,
  CompactDoctor,
  PendingConfirmation,
  ReplyLanguage,
  ReplyView,
} from './types';

type L = ReplyLanguage;

function pick<T>(lang: L, options: Record<L, T>): T {
  return options[lang];
}

export function joinList(items: string[], lang: L): string {
  const and = pick(lang, { en: 'and', hinglish: 'aur', hi: 'और' });
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} ${and} ${items[items.length - 1]}`;
}

// "14:30" -> "2:30 PM" / "दोपहर 2:30 बजे"
export function sayClock(hhmm: string, lang: L): string {
  const [h, m] = hhmm.split(':').map(Number);
  const mm = String(m).padStart(2, '0');
  const h12 = h % 12 || 12;
  if (lang === 'hi') return `${hindiPartOfDay(h)} ${h12}:${mm} बजे`;
  return `${h12}:${mm} ${h >= 12 ? 'PM' : 'AM'}`;
}

function dateAtNoon(dateStr: string): Date {
  return new Date(`${dateStr}T12:00:00Z`);
}

// "today", "tomorrow", or "Friday, December 26"
export function sayDay(dateStr: string, timeZone: string, lang: L): string {
  if (dateStr === localDate(timeZone)) return pick(lang, { en: 'today', hinglish: 'aaj', hi: 'आज' });
  if (dateStr === localDate(timeZone, 1)) {
    return pick(lang, { en: 'tomorrow', hinglish: 'kal', hi: 'कल' });
  }
  const format = (locale: string) =>
    new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC',
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      numberingSystem: 'latn',
    }).format(dateAtNoon(dateStr));
  return lang === 'hi' ? format('hi-IN') : format('en-US');
}

// "tomorrow" stays as it is; a dated day needs its preposition: "on Friday", "Friday ko".
function onDay(day: string, lang: L): string {
  const relative = ['today', 'tomorrow', 'aaj', 'kal', 'आज', 'कल'].includes(day);
  if (relative) return day;
  return pick(lang, { en: `on ${day}`, hinglish: `${day} ko`, hi: `${day} को` });
}

export function sayWhen(iso: string, timeZone: string, lang: L): string {
  const date = new Date(iso);
  if (lang === 'hi') return formatHindiDateTime(date, timeZone);
  const text = formatDateTime(date, timeZone);
  return lang === 'hinglish' ? text.replace(' at ', ' ko ') : text;
}

const DAY_NAMES: Record<L, string[]> = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  hinglish: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  hi: ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'],
};

// "Monday to Saturday, 9:00 AM to 6:00 PM"
function sayHours(hours: { days: number[]; start: string; end: string }, lang: L): string {
  const names = DAY_NAMES[lang];
  // Read a week that starts on Monday, so Mon-Sat is not announced as "Monday ... and Sunday".
  const days = [...hours.days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  const consecutive = days.every((d, i) => i === 0 || (d + 6) % 7 === ((days[i - 1] + 6) % 7) + 1);
  const to = pick(lang, { en: 'to', hinglish: 'se', hi: 'से' });
  const dayText =
    days.length === 7
      ? pick(lang, { en: 'every day', hinglish: 'roz', hi: 'रोज़' })
      : days.length > 2 && consecutive
        ? `${names[days[0]]} ${to} ${names[days[days.length - 1]]}`
        : joinList(days.map((d) => names[d]), lang);
  const from = sayClock(hours.start, lang);
  const until = sayClock(hours.end, lang);
  return pick(lang, {
    en: `${dayText}, ${from} to ${until}`,
    hinglish: `${dayText}, ${from} se ${until} tak`,
    hi: `${dayText}, ${from} से ${until} तक`,
  });
}

function doctorLine(d: CompactDoctor, lang: L): string {
  return pick(lang, {
    en: `${d.name}, ${d.specialty} at ${d.clinicName}`,
    hinglish: `${d.name}, ${d.specialty}, ${d.clinicName} mein`,
    hi: `${d.name}, ${d.specialty}, ${d.clinicName} में`,
  });
}

function statusLine(a: CompactAppointment, lang: L): string {
  if (a.status === 'CONFIRMED') {
    return pick(lang, { en: 'It is confirmed.', hinglish: 'Yeh confirmed hai.', hi: 'यह कन्फ़र्म है।' });
  }
  return pick(lang, {
    en: 'The clinic has not confirmed it yet.',
    hinglish: 'Clinic ne ise abhi confirm nahi kiya hai.',
    hi: 'क्लिनिक ने इसे अभी कन्फ़र्म नहीं किया है।',
  });
}

function appointmentLine(a: CompactAppointment, lang: L): string {
  const when = sayWhen(a.appointmentDate, a.timezone, lang);
  return pick(lang, {
    en: `${a.serviceName} with ${a.doctorName} on ${when}`,
    hinglish: `${a.doctorName} ke saath ${a.serviceName}, ${when}`,
    hi: `${a.doctorName} के साथ ${a.serviceName}, ${when}`,
  });
}

// The read-back is built here rather than by the model, so it always matches what will be saved.
export function confirmationQuestion(
  pending: PendingConfirmation,
  lang: L,
  patientTimezone: string
): string {
  const { payload } = pending;
  const when = sayWhen(payload.appointmentDate, payload.timezone, lang);
  const timeIn = (timeZone: string) =>
    new Date(payload.appointmentDate).toLocaleString('en-US', { timeZone });
  const sameClock = timeIn(payload.timezone) === timeIn(patientTimezone);
  const { serviceName: service, doctorName: doctor, clinicName: clinic } = payload;

  if (lang === 'hi') {
    const time = sameClock ? when : `${when}, क्लिनिक के समय के अनुसार`;
    const question = {
      BOOK: 'क्या मैं इसे बुक कर दूँ?',
      RESCHEDULE: 'क्या मैं अपॉइंटमेंट इस समय पर बदल दूँ?',
      CANCEL: 'क्या मैं यह अपॉइंटमेंट कैंसल कर दूँ?',
    }[pending.action];
    return `कृपया पुष्टि करें: ${clinic} में ${doctor} के साथ ${service}, ${time}। ${question}`;
  }
  if (lang === 'hinglish') {
    const time = sameClock ? when : `${when}, clinic ke time ke hisaab se`;
    const question = {
      BOOK: 'Kya main ise book kar doon?',
      RESCHEDULE: 'Kya main appointment is time par badal doon?',
      CANCEL: 'Kya main yeh appointment cancel kar doon?',
    }[pending.action];
    return `Confirm kar lijiye: ${clinic} mein ${doctor} ke saath ${service}, ${time}. ${question}`;
  }
  const details = `${service} with ${doctor} at ${clinic}`;
  const time = sameClock ? when : `${when}, clinic time`;
  if (pending.action === 'BOOK') return `Just to confirm: ${details} on ${time}. Shall I book it?`;
  if (pending.action === 'RESCHEDULE') {
    return `Just to confirm: move your ${details} to ${time}. Shall I go ahead?`;
  }
  return `Just to confirm: cancel your ${details} on ${time}. Shall I go ahead?`;
}

export function renderView(view: ReplyView, lang: L): string | null {
  switch (view.kind) {
    case 'CONFIRM':
      return null; // the supervisor reads the staged confirmation itself
    case 'SLOTS': {
      const day = onDay(sayDay(view.date, view.timezone, lang), lang);
      const times = joinList(view.times.map((t) => sayClock(t, lang)), lang);
      if (view.requestedTime) {
        const asked = sayClock(view.requestedTime, lang);
        return pick(lang, {
          en: `${asked} is not open with ${view.doctorName} ${day}. The closest times are ${times}. Which one would you like?`,
          hinglish: `${view.doctorName} ke paas ${day} ${asked} khaali nahi hai. Sabse paas ke time hain ${times}. Aap kaunsa lena chahenge?`,
          hi: `${view.doctorName} के पास ${day} ${asked} खाली नहीं है। सबसे पास के समय हैं ${times}। आप कौन सा लेना चाहेंगे?`,
        });
      }
      const more = view.totalOpen > view.times.length;
      return pick(lang, {
        en: `${view.doctorName} is free ${day} at ${times}${more ? ', and there are later times too' : ''}. Which time works for you?`,
        hinglish: `${view.doctorName} ${day} ${times} par available hain${more ? ', aur baad ke time bhi hain' : ''}. Aapko kaunsa time theek rahega?`,
        hi: `${view.doctorName} ${day} ${times} पर उपलब्ध हैं${more ? ', और बाद के समय भी हैं' : ''}। आपको कौन सा समय ठीक रहेगा?`,
      });
    }
    case 'NO_SLOTS': {
      const day = onDay(sayDay(view.date, view.timezone, lang), lang);
      const none = pick(lang, {
        en: `${view.doctorName} has no open time ${day}.`,
        hinglish: `${view.doctorName} ke paas ${day} koi time khaali nahi hai.`,
        hi: `${view.doctorName} के पास ${day} कोई समय खाली नहीं है।`,
      });
      if (!view.nextDate || !view.nextTimes?.length) {
        return (
          `${none} ` +
          pick(lang, {
            en: 'I could not find an opening in the next two weeks either. Would you like me to ask the clinic to contact you?',
            hinglish: 'Agle do hafton mein bhi koi time nahi mila. Kya main clinic se aapko contact karne ke liye kahoon?',
            hi: 'अगले दो हफ़्तों में भी कोई समय नहीं मिला। क्या मैं क्लिनिक से आपसे संपर्क करने के लिए कहूँ?',
          })
        );
      }
      const nextDay = onDay(sayDay(view.nextDate, view.timezone, lang), lang);
      const times = joinList(view.nextTimes.map((t) => sayClock(t, lang)), lang);
      return (
        `${none} ` +
        pick(lang, {
          en: `The next opening is ${nextDay} at ${times}. Would one of those work?`,
          hinglish: `Agla time ${nextDay} ${times} par hai. Kya inmein se koi theek rahega?`,
          hi: `अगला समय ${nextDay} ${times} पर है। क्या इनमें से कोई ठीक रहेगा?`,
        })
      );
    }
    case 'CHOOSE_DOCTOR': {
      const list = joinList(view.doctors.slice(0, 4).map((d) => doctorLine(d, lang)), lang);
      const lead = view.notFound
        ? pick(lang, {
            en: `I could not find a doctor called ${view.notFound}. `,
            hinglish: `Mujhe ${view.notFound} naam ke doctor nahi mile. `,
            hi: `मुझे ${view.notFound} नाम के डॉक्टर नहीं मिले। `,
          })
        : '';
      return (
        lead +
        pick(lang, {
          en: `We have ${list}. Who would you like to see?`,
          hinglish: `Hamare paas hain ${list}. Aap kisse milna chahenge?`,
          hi: `हमारे पास हैं ${list}। आप किससे मिलना चाहेंगे?`,
        })
      );
    }
    case 'NO_DOCTORS':
      return pick(lang, {
        en: `I could not find ${view.specialty ? `a ${view.specialty} doctor` : 'any doctors'} in CareLoop right now. Would you like me to check another specialty?`,
        hinglish: `Abhi CareLoop mein ${view.specialty ? `${view.specialty} ke doctor` : 'koi doctor'} nahi mile. Kya main koi aur specialty dekhoon?`,
        hi: `अभी केयरलूप में ${view.specialty ? `${view.specialty} के डॉक्टर` : 'कोई डॉक्टर'} नहीं मिले। क्या मैं कोई और स्पेशलिटी देखूँ?`,
      });
    case 'CHOOSE_SERVICE': {
      const list = joinList(view.services.slice(0, 5), lang);
      return pick(lang, {
        en: `${view.doctorName}'s clinic offers ${list}. Which one do you need?`,
        hinglish: `${view.doctorName} ke clinic mein ${list} hote hain. Aapko kaunsa chahiye?`,
        hi: `${view.doctorName} के क्लिनिक में ${list} होते हैं। आपको कौन सा चाहिए?`,
      });
    }
    case 'EXISTING_APPOINTMENT': {
      const line = appointmentLine(view.appointment, lang);
      return pick(lang, {
        en: `You already have ${line}. Do you want to move that appointment, or book another one as well?`,
        hinglish: `Aapka pehle se appointment hai: ${line}. Kya aap usi ko badalna chahte hain, ya ek aur book karna hai?`,
        hi: `आपका पहले से अपॉइंटमेंट है: ${line}। क्या आप उसी को बदलना चाहते हैं, या एक और बुक करना है?`,
      });
    }
    case 'DOCTORS': {
      const list = joinList(view.doctors.slice(0, 5).map((d) => doctorLine(d, lang)), lang);
      return pick(lang, {
        en: `We have ${list}. Would you like to book with one of them?`,
        hinglish: `Hamare paas hain ${list}. Kya aap inmein se kisi ke saath appointment lena chahenge?`,
        hi: `हमारे पास हैं ${list}। क्या आप इनमें से किसी के साथ अपॉइंटमेंट लेना चाहेंगे?`,
      });
    }
    case 'CLINICS': {
      if (view.clinics.length === 0) {
        return pick(lang, {
          en: 'I could not find a matching clinic in CareLoop.',
          hinglish: 'Mujhe CareLoop mein aisa koi clinic nahi mila.',
          hi: 'मुझे केयरलूप में ऐसा कोई क्लिनिक नहीं मिला।',
        });
      }
      const list = joinList(
        view.clinics.slice(0, 4).map((c) => (c.city ? `${c.name}, ${c.city}` : c.name)),
        lang
      );
      return pick(lang, {
        en: `${view.clinics.length === 1 ? 'I found' : 'The clinics are'} ${list}. What would you like to know?`,
        hinglish: `Clinic hain ${list}. Aap kya jaanna chahenge?`,
        hi: `क्लिनिक हैं ${list}। आप क्या जानना चाहेंगे?`,
      });
    }
    case 'CLINIC_INFO': {
      const c = view.clinic;
      const services = view.services.length ? joinList(view.services.slice(0, 4), lang) : '';
      const hours = view.hours ? sayHours(view.hours, lang) : '';
      return pick(lang, {
        en: `${c.name} is at ${view.street}, ${c.city}. The phone number is ${c.phone}. ${hours ? `Doctors see patients ${hours}. ` : ''}${services ? `They offer ${services}.` : ''}`,
        hinglish: `${c.name} ka address hai ${view.street}, ${c.city}. Phone number hai ${c.phone}. ${hours ? `Doctor ${hours} milte hain. ` : ''}${services ? `Yahan ${services} hote hain.` : ''}`,
        hi: `${c.name} का पता है ${view.street}, ${c.city}। फ़ोन नंबर है ${c.phone}। ${hours ? `डॉक्टर ${hours} मिलते हैं। ` : ''}${services ? `यहाँ ${services} होते हैं।` : ''}`,
      }).trim();
    }
    case 'SERVICES': {
      if (view.services.length === 0) {
        return pick(lang, {
          en: `${view.clinicName} has no services listed yet.`,
          hinglish: `${view.clinicName} mein abhi koi service listed nahi hai.`,
          hi: `${view.clinicName} में अभी कोई सेवा दर्ज नहीं है।`,
        });
      }
      const list = joinList(view.services.slice(0, 6).map((s) => s.name), lang);
      return pick(lang, {
        en: `${view.clinicName} offers ${list}. Would you like to book one?`,
        hinglish: `${view.clinicName} mein ${list} hote hain. Kya aap koi book karna chahenge?`,
        hi: `${view.clinicName} में ${list} होते हैं। क्या आप कोई बुक करना चाहेंगे?`,
      });
    }
    case 'APPOINTMENTS': {
      const [first, ...rest] = view.appointments;
      if (rest.length === 0) {
        return pick(lang, {
          en: `You have ${appointmentLine(first, lang)}, at ${first.clinicName}. ${statusLine(first, lang)}`,
          hinglish: `Aapka appointment hai ${appointmentLine(first, lang)}, ${first.clinicName} mein. ${statusLine(first, lang)}`,
          hi: `आपका अपॉइंटमेंट है ${appointmentLine(first, lang)}, ${first.clinicName} में। ${statusLine(first, lang)}`,
        });
      }
      const list = joinList(view.appointments.slice(0, 3).map((a) => appointmentLine(a, lang)), lang);
      return pick(lang, {
        en: `You have ${view.appointments.length} upcoming appointments: ${list}.`,
        hinglish: `Aapke ${view.appointments.length} appointment aane wale hain: ${list}.`,
        hi: `आपके ${view.appointments.length} अपॉइंटमेंट आने वाले हैं: ${list}।`,
      });
    }
    case 'CHOOSE_APPOINTMENT': {
      const list = joinList(view.appointments.slice(0, 3).map((a) => appointmentLine(a, lang)), lang);
      const verb = pick(lang, {
        en: view.action === 'MOVE' ? 'move' : 'cancel',
        hinglish: view.action === 'MOVE' ? 'badalna' : 'cancel karna',
        hi: view.action === 'MOVE' ? 'बदलना' : 'कैंसल करना',
      });
      return pick(lang, {
        en: `You have ${list}. Which one do you want to ${verb}?`,
        hinglish: `Aapke appointment hain: ${list}. Aap kaunsa ${verb} chahte hain?`,
        hi: `आपके अपॉइंटमेंट हैं: ${list}। आप कौन सा ${verb} चाहते हैं?`,
      });
    }
    case 'NO_APPOINTMENTS':
      return pick(lang, {
        en: 'You do not have any upcoming appointments. Would you like to book one?',
        hinglish: 'Aapka koi aane wala appointment nahi hai. Kya aap ek book karna chahenge?',
        hi: 'आपका कोई आने वाला अपॉइंटमेंट नहीं है। क्या आप एक बुक करना चाहेंगे?',
      });
    case 'PREP':
      if (view.instructions) {
        return pick(lang, {
          en: `For ${view.serviceName}, the clinic says: ${view.instructions}`,
          hinglish: `${view.serviceName} ke liye clinic ne kaha hai: ${view.instructions}`,
          hi: `${view.serviceName} के लिए क्लिनिक ने कहा है: ${view.instructions}`,
        });
      }
      return pick(lang, {
        en: `The clinic has not added preparation instructions for ${view.serviceName}. Would you like me to ask them for you?`,
        hinglish: `Clinic ne ${view.serviceName} ke liye taiyari ke instructions nahi diye hain. Kya main unse aapke liye pooch loon?`,
        hi: `क्लिनिक ने ${view.serviceName} के लिए तैयारी के निर्देश नहीं दिए हैं। क्या मैं उनसे आपके लिए पूछ लूँ?`,
      });
    case 'HEALTH_UPDATE_SAVED': {
      const clinic = view.clinicName;
      return (
        pick(lang, {
          en: `Thank you for telling me. I have noted this for ${clinic ?? 'your clinic'} to review.`,
          hinglish: `Batane ke liye shukriya. Maine yeh ${clinic ?? 'aapke clinic'} ke liye note kar liya hai.`,
          hi: `बताने के लिए धन्यवाद। मैंने यह ${clinic ?? 'आपके क्लिनिक'} के लिए नोट कर लिया है।`,
        }) +
        (view.questionSent
          ? pick(lang, {
              en: ' I have also passed your question to the doctor.',
              hinglish: ' Aapka sawal bhi doctor tak pahuncha diya hai.',
              hi: ' आपका सवाल भी डॉक्टर तक पहुँचा दिया है।',
            })
          : '') +
        pick(lang, {
          en: ' I cannot give medical advice myself. If you feel worse, please contact the clinic or emergency services. Would you like to book an appointment?',
          hinglish: ' Main khud medical salah nahi de sakti. Agar tabiyat zyada kharab ho, toh clinic ya emergency services se sampark karein. Kya aap appointment book karna chahenge?',
          hi: ' मैं खुद चिकित्सा सलाह नहीं दे सकती। अगर तबीयत ज़्यादा ख़राब हो, तो क्लिनिक या आपातकालीन सेवाओं से संपर्क करें। क्या आप अपॉइंटमेंट बुक करना चाहेंगे?',
        })
      );
    }
    case 'QUESTION_SENT':
      return pick(lang, {
        en: `I am not able to answer medical questions myself, so I have sent your question to ${view.clinicName ?? 'the clinic team'}. When a clinician replies, I will read the answer to you. Is there anything else?`,
        hinglish: `Main khud medical sawalon ka jawab nahi de sakti, isliye maine aapka sawal ${view.clinicName ?? 'clinic team'} ko bhej diya hai. Jab doctor jawab denge, main aapko padh kar suna doongi. Aur kuch?`,
        hi: `मैं खुद चिकित्सा संबंधी सवालों का जवाब नहीं दे सकती, इसलिए मैंने आपका सवाल ${view.clinicName ?? 'क्लिनिक टीम'} को भेज दिया है। जब डॉक्टर जवाब देंगे, मैं आपको पढ़कर सुना दूँगी। और कुछ?`,
      });
    case 'STAFF_REQUEST_SENT':
      return pick(lang, {
        en: `I have logged a request for ${view.clinicName ?? 'the clinic'} staff to contact you. Nobody has been called live yet. Is there anything else I can help with?`,
        hinglish: `Maine ${view.clinicName ?? 'clinic'} staff ke liye request likh di hai ki woh aapse sampark karein. Abhi kisi ko live call nahi hui hai. Aur kuch madad chahiye?`,
        hi: `मैंने ${view.clinicName ?? 'क्लिनिक'} स्टाफ़ के लिए अनुरोध दर्ज कर दिया है कि वे आपसे संपर्क करें। अभी किसी को लाइव कॉल नहीं हुई है। और कुछ मदद चाहिए?`,
      });
    case 'SLOT_NOT_OFFERED':
      return pick(lang, {
        en: 'That time is not one of the open slots. Please choose one of the times I mentioned, or tell me another day.',
        hinglish: 'Woh time khaali slots mein nahi hai. Jo time maine bataye unmein se chuniye, ya koi aur din bataiye.',
        hi: 'वह समय खाली स्लॉट में नहीं है। जो समय मैंने बताए उनमें से चुनिए, या कोई और दिन बताइए।',
      });
    case 'ASK_DATE':
      return pick(lang, {
        en: `Which day would you like to see ${view.doctorName}?`,
        hinglish: `Aap ${view.doctorName} se kis din milna chahenge?`,
        hi: `आप ${view.doctorName} से किस दिन मिलना चाहेंगे?`,
      });
    default:
      return null;
  }
}

// --- Fixed lines ---

export const say = {
  greeting: (name: string, lang: L) =>
    pick(lang, {
      en: `Hello ${name}, CareLoop here. How can I help you today?`,
      hinglish: `Namaste ${name}, main CareLoop bol rahi hoon. Bataiye, main aapki kya madad kar sakti hoon?`,
      hi: `नमस्ते ${name}, मैं केयरलूप बोल रही हूँ। बताइए, मैं आपकी क्या मदद कर सकती हूँ?`,
    }),
  help: (lang: L) =>
    pick(lang, {
      en: 'I can book, move or cancel appointments, tell you about clinics and doctors, note how you are feeling for your doctor, and pass your questions to the clinic. I cannot give medical advice. What would you like to do?',
      hinglish: 'Main appointment book, change ya cancel kar sakti hoon, clinic aur doctors ke baare mein bata sakti hoon, aapki tabiyat doctor ke liye note kar sakti hoon, aur aapke sawal clinic tak pahuncha sakti hoon. Main medical salah nahi de sakti. Aap kya karna chahenge?',
      hi: 'मैं अपॉइंटमेंट बुक, बदल या कैंसल कर सकती हूँ, क्लिनिक और डॉक्टरों के बारे में बता सकती हूँ, आपकी तबीयत डॉक्टर के लिए नोट कर सकती हूँ, और आपके सवाल क्लिनिक तक पहुँचा सकती हूँ। मैं चिकित्सा सलाह नहीं दे सकती। आप क्या करना चाहेंगे?',
    }),
  welcome: (lang: L) =>
    pick(lang, {
      en: 'You are welcome. Is there anything else I can do?',
      hinglish: 'Koi baat nahi. Kya main aur kuch madad kar sakti hoon?',
      hi: 'कोई बात नहीं। क्या मैं और कुछ मदद कर सकती हूँ?',
    }),
  goodbye: (name: string, lang: L) =>
    pick(lang, {
      en: `Take care, ${name}. Goodbye.`,
      hinglish: `Apna dhyan rakhiye, ${name}. Namaste.`,
      hi: `अपना ध्यान रखिए, ${name}। नमस्ते।`,
    }),
  didNotCatch: (awaitingYesNo: boolean, lang: L) =>
    pick(lang, {
      en: `Sorry, I did not catch that. ${awaitingYesNo ? 'Please say yes or no.' : 'Could you say it again?'}`,
      hinglish: `Maaf kijiye, main samajh nahi paayi. ${awaitingYesNo ? 'Kripya haan ya nahi kahiye.' : 'Kya aap dobara bol sakte hain?'}`,
      hi: `माफ़ कीजिए, मैं समझ नहीं पाई। ${awaitingYesNo ? 'कृपया हाँ या नहीं कहें।' : 'कृपया दोबारा कहें।'}`,
    }),
  declined: (lang: L) =>
    pick(lang, {
      en: 'Okay, I have not changed anything. What else can I do for you?',
      hinglish: 'Theek hai, maine kuch nahi badla. Aur kya madad kar sakti hoon?',
      hi: 'ठीक है, मैंने कुछ नहीं बदला। और क्या मदद कर सकती हूँ?',
    }),
  confirmationExpired: (lang: L) =>
    pick(lang, {
      en: 'That confirmation has expired. Please tell me the appointment details again.',
      hinglish: 'Woh confirmation expire ho gaya. Kripya appointment ki details dobara bataiye.',
      hi: 'वह पुष्टि समाप्त हो चुकी है। कृपया अपॉइंटमेंट की जानकारी दोबारा बताइए।',
    }),
  booked: (p: { service: string; doctor: string; clinic: string; when: string }, lang: L) =>
    pick(lang, {
      en: `Done. Your request for ${p.service} with ${p.doctor} at ${p.clinic} on ${p.when} is saved, and I have checked it in the clinic's records. The clinic still has to confirm it.`,
      hinglish: `Ho gaya. ${p.clinic} mein ${p.doctor} ke saath ${p.service} ka aapka request ${p.when} ke liye save ho gaya hai, aur maine clinic ke records mein check kar liya hai. Clinic ko abhi ise confirm karna hai.`,
      hi: `हो गया। ${p.clinic} में ${p.doctor} के साथ ${p.service} का आपका अनुरोध ${p.when} के लिए दर्ज हो गया है, और मैंने क्लिनिक के रिकॉर्ड में जाँच लिया है। क्लिनिक को अभी इसे कन्फ़र्म करना है।`,
    }),
  rescheduled: (p: { when: string }, lang: L) =>
    pick(lang, {
      en: `Done. Your appointment is moved to ${p.when}, and I have checked it in the clinic's records. The clinic will confirm the new time.`,
      hinglish: `Ho gaya. Aapka appointment ${p.when} par shift ho gaya hai, aur maine clinic ke records mein check kar liya hai. Clinic naya time confirm karega.`,
      hi: `हो गया। आपका अपॉइंटमेंट ${p.when} पर बदल दिया गया है, और मैंने क्लिनिक के रिकॉर्ड में जाँच लिया है। क्लिनिक नया समय कन्फ़र्म करेगा।`,
    }),
  cancelled: (p: { service: string; clinic: string }, lang: L) =>
    pick(lang, {
      en: `Done. Your ${p.service} appointment at ${p.clinic} is cancelled, and I have checked that in the clinic's records.`,
      hinglish: `Ho gaya. ${p.clinic} mein aapka ${p.service} appointment cancel ho gaya hai, aur maine clinic ke records mein check kar liya hai.`,
      hi: `हो गया। ${p.clinic} में आपका ${p.service} अपॉइंटमेंट कैंसल हो गया है, और मैंने क्लिनिक के रिकॉर्ड में जाँच लिया है।`,
    }),
  slotTaken: (times: string[], lang: L) =>
    times.length > 0
      ? pick(lang, {
          en: `Someone just took that slot. The open times that day are now ${joinList(times, lang)}. Which one would you like?`,
          hinglish: `Woh slot abhi kisi aur ne le liya. Us din ab ${joinList(times, lang)} khaali hain. Aap kaunsa lenge?`,
          hi: `वह स्लॉट अभी किसी और ने ले लिया। उस दिन अब ${joinList(times, lang)} खाली हैं। आप कौन सा लेंगे?`,
        })
      : pick(lang, {
          en: 'Someone just took that slot, and nothing else is open that day. Shall I check another day?',
          hinglish: 'Woh slot abhi kisi aur ne le liya, aur us din aur koi time khaali nahi hai. Kya main koi aur din dekhoon?',
          hi: 'वह स्लॉट अभी किसी और ने ले लिया, और उस दिन कोई और समय खाली नहीं है। क्या मैं कोई और दिन देखूँ?',
        }),
  actionFailed: (lang: L) =>
    pick(lang, {
      en: 'I could not save that, so nothing has changed. I have told the clinic so they can help. Would you like to try a different time?',
      hinglish: 'Main yeh save nahi kar paayi, isliye kuch nahi badla. Maine clinic ko bata diya hai taaki woh madad kar sakein. Kya aap koi aur time try karna chahenge?',
      hi: 'मैं यह दर्ज नहीं कर पाई, इसलिए कुछ नहीं बदला। मैंने क्लिनिक को बता दिया है ताकि वे मदद कर सकें। क्या आप कोई और समय आज़माना चाहेंगे?',
    }),
  cannotThinkNow: (lang: L) =>
    pick(lang, {
      en: 'I am sorry, I cannot take new requests for a little while. Please try again shortly, or use the Appointments page.',
      hinglish: 'Maaf kijiye, main abhi thodi der naye request nahi le pa rahi. Kripya thodi der baad try karein, ya Appointments page use karein.',
      hi: 'माफ़ कीजिए, मैं अभी थोड़ी देर नए अनुरोध नहीं ले पा रही। कृपया थोड़ी देर बाद कोशिश करें, या अपॉइंटमेंट पेज का उपयोग करें।',
    }),
  couldNotComplete: (lang: L) =>
    pick(lang, {
      en: 'Sorry, I could not work that out. Could you say it another way?',
      hinglish: 'Maaf kijiye, main yeh samajh nahi paayi. Kya aap doosre tareeke se bol sakte hain?',
      hi: 'माफ़ कीजिए, मैं यह समझ नहीं पाई। क्या आप दूसरे तरीके से कह सकते हैं?',
    }),
  anythingElse: (lang: L) =>
    pick(lang, {
      en: 'Is there anything else I can help you with?',
      hinglish: 'Kya main aur kisi cheez mein madad kar sakti hoon?',
      hi: 'क्या मैं और किसी चीज़ में मदद कर सकती हूँ?',
    }),

  // --- Calls placed for the clinic ---
  outboundIdentity: (p: { clinic: string; name: string }, lang: L) =>
    pick(lang, {
      en: `Hello, this is CareLoop calling on behalf of ${p.clinic}. Am I speaking with ${p.name}?`,
      hinglish: `Namaste, main CareLoop bol rahi hoon, ${p.clinic} ki taraf se. Kya meri baat ${p.name} se ho rahi hai?`,
      hi: `नमस्ते, मैं केयरलूप बोल रही हूँ, ${p.clinic} की तरफ़ से। क्या मेरी बात ${p.name} से हो रही है?`,
    }),
  identityRetry: (p: { clinic: string; name: string }, lang: L) =>
    pick(lang, {
      en: `I am CareLoop, the care assistant for ${p.clinic}, and I have a message for ${p.name}. Is that you? Please say yes or no.`,
      hinglish: `Main CareLoop hoon, ${p.clinic} ki care assistant, aur mere paas ${p.name} ke liye ek sandesh hai. Kya aap hi hain? Kripya haan ya nahi kahiye.`,
      hi: `मैं केयरलूप हूँ, ${p.clinic} की केयर असिस्टेंट, और मेरे पास ${p.name} के लिए एक संदेश है। क्या आप ही हैं? कृपया हाँ या नहीं कहें।`,
    }),
  wrongPerson: (lang: L) =>
    pick(lang, {
      en: 'Sorry to disturb you. I will try again later. Goodbye.',
      hinglish: 'Pareshan karne ke liye maafi. Main baad mein dobara try karoongi. Namaste.',
      hi: 'परेशान करने के लिए माफ़ी। मैं बाद में दोबारा कोशिश करूँगी। नमस्ते।',
    }),
  messageOffer: (p: { name: string; clinic: string; count: number }, lang: L) =>
    pick(lang, {
      en: `Hello ${p.name}, CareLoop here. ${p.clinic} has left ${p.count > 1 ? `${p.count} messages` : 'a message'} for you. Shall I read ${p.count > 1 ? 'them' : 'it'} now?`,
      hinglish: `Namaste ${p.name}, main CareLoop bol rahi hoon. ${p.clinic} ne aapke liye ${p.count > 1 ? `${p.count} sandesh chhode hain` : 'ek sandesh chhoda hai'}. Kya main abhi padh kar sunaoon?`,
      hi: `नमस्ते ${p.name}, मैं केयरलूप बोल रही हूँ। ${p.clinic} ने आपके लिए ${p.count > 1 ? `${p.count} संदेश छोड़े हैं` : 'एक संदेश छोड़ा है'}। क्या मैं अभी पढ़कर सुनाऊँ?`,
    }),
  offerDeclined: (lang: L) =>
    pick(lang, {
      en: 'No problem, it will wait in your messages. How can I help you?',
      hinglish: 'Koi baat nahi, woh aapke messages mein rahega. Bataiye, main kya madad karoon?',
      hi: 'कोई बात नहीं, वह आपके संदेशों में रहेगा। बताइए, मैं क्या मदद करूँ?',
    }),
  instruction: (p: { from: string; message: string }, lang: L) =>
    pick(lang, {
      en: `${p.from} has this message for you. ${p.message}`,
      hinglish: `${p.from} ne aapke liye yeh sandesh diya hai. ${p.message}`,
      hi: `${p.from} ने आपके लिए यह संदेश दिया है। ${p.message}`,
    }),
  doctorReply: (p: { from: string; question: string; message: string }, lang: L) =>
    p.question
      ? pick(lang, {
          en: `You had asked: ${p.question} ${p.from} replied: ${p.message}`,
          hinglish: `Aapne poocha tha: ${p.question} ${p.from} ka jawab hai: ${p.message}`,
          hi: `आपने पूछा था: ${p.question} ${p.from} का जवाब है: ${p.message}`,
        })
      : pick(lang, {
          en: `About your earlier question, ${p.from} replied: ${p.message}`,
          hinglish: `Aapke pichhle sawal par ${p.from} ka jawab hai: ${p.message}`,
          hi: `आपके पिछले सवाल पर ${p.from} का जवाब है: ${p.message}`,
        }),
  comprehensionCheck: (lang: L) =>
    pick(lang, {
      en: 'Did you understand that, or should I repeat it?',
      hinglish: 'Kya aapko yeh samajh aa gaya, ya main dobara bataoon?',
      hi: 'क्या आपको यह समझ आ गया, या मैं दोबारा बताऊँ?',
    }),
  repeating: (lang: L) =>
    pick(lang, { en: 'Sure, here it is again.', hinglish: 'Zaroor, dobara sunaati hoon.', hi: 'ज़रूर, दोबारा सुनाती हूँ।' }),
  acknowledged: (clinic: string, lang: L) =>
    pick(lang, {
      en: `Thank you. I have let ${clinic} know that you received it.`,
      hinglish: `Shukriya. Maine ${clinic} ko bata diya hai ki aapko sandesh mil gaya.`,
      hi: `धन्यवाद। मैंने ${clinic} को बता दिया है कि आपको संदेश मिल गया।`,
    }),
  askWhatIsUnclear: (clinic: string, lang: L) =>
    pick(lang, {
      en: `No problem. Tell me what is unclear and I will pass your question to ${clinic}.`,
      hinglish: `Koi baat nahi. Bataiye kya samajh nahi aaya, main aapka sawal ${clinic} tak pahuncha doongi.`,
      hi: `कोई बात नहीं। बताइए क्या समझ नहीं आया, मैं आपका सवाल ${clinic} तक पहुँचा दूँगी।`,
    }),
  clarificationSent: (clinic: string, lang: L) =>
    pick(lang, {
      en: `I cannot answer that myself, so I have sent your question to ${clinic}. Someone from the clinic will get back to you.`,
      hinglish: `Main iska jawab khud nahi de sakti, isliye maine aapka sawal ${clinic} ko bhej diya hai. Clinic se koi aapko jawab dega.`,
      hi: `मैं इसका जवाब खुद नहीं दे सकती, इसलिए मैंने आपका सवाल ${clinic} को भेज दिया है। क्लिनिक से कोई आपको जवाब देगा।`,
    }),
  reminder: (
    p: { service: string; doctor: string; clinic: string; when: string; prep: string },
    lang: L
  ) =>
    pick(lang, {
      en: `This is a reminder that you have ${p.service} with ${p.doctor} at ${p.clinic} on ${p.when}.${p.prep ? ` The clinic asks you to note: ${p.prep}` : ''} Will you be able to come?`,
      hinglish: `Yaad dilana tha ki ${p.clinic} mein ${p.doctor} ke saath aapka ${p.service} ${p.when} hai.${p.prep ? ` Clinic ne kaha hai: ${p.prep}` : ''} Kya aap aa payenge?`,
      hi: `याद दिलाना था कि ${p.clinic} में ${p.doctor} के साथ आपका ${p.service} ${p.when} को है।${p.prep ? ` क्लिनिक ने कहा है: ${p.prep}` : ''} क्या आप आ पाएँगे?`,
    }),
  reminderYes: (lang: L) =>
    pick(lang, {
      en: 'Good, I have noted that you will be there.',
      hinglish: 'Achha, maine note kar liya hai ki aap aayenge.',
      hi: 'अच्छा, मैंने नोट कर लिया है कि आप आएँगे।',
    }),
  reminderNo: (lang: L) =>
    pick(lang, {
      en: 'Okay, I have noted that for the clinic. If you want to move or cancel it, just tell me.',
      hinglish: 'Theek hai, maine clinic ke liye note kar liya hai. Agar aap ise badalna ya cancel karna chahte hain, toh bataiye.',
      hi: 'ठीक है, मैंने क्लिनिक के लिए नोट कर लिया है। अगर आप इसे बदलना या कैंसल करना चाहते हैं, तो बताइए।',
    }),
  followUpIntro: (p: { from: string; count: number }, lang: L) =>
    pick(lang, {
      en: `${p.from} asked me to check how you are doing. I have ${p.count === 1 ? 'one short question' : `${p.count} short questions`}.`,
      hinglish: `${p.from} ne mujhse aapka haal poochne ko kaha hai. Mere paas ${p.count === 1 ? 'ek chhota sawal' : `${p.count} chhote sawal`} hain.`,
      hi: `${p.from} ने मुझसे आपका हाल पूछने को कहा है। मेरे पास ${p.count === 1 ? 'एक छोटा सवाल' : `${p.count} छोटे सवाल`} हैं।`,
    }),
  followUpAnythingElse: (lang: L) =>
    pick(lang, {
      en: 'Thank you. Is there anything else you would like the doctor to know?',
      hinglish: 'Shukriya. Kya aap doctor ko aur kuch batana chahenge?',
      hi: 'धन्यवाद। क्या आप डॉक्टर को और कुछ बताना चाहेंगे?',
    }),
  followUpDone: (clinic: string, lang: L) =>
    pick(lang, {
      en: `Thank you. I have shared your answers with ${clinic}, and a clinician will review them.`,
      hinglish: `Shukriya. Maine aapke jawab ${clinic} ko bhej diye hain, aur doctor unhe dekhenge.`,
      hi: `धन्यवाद। मैंने आपके जवाब ${clinic} को भेज दिए हैं, और डॉक्टर उन्हें देखेंगे।`,
    }),
  oneMoreMessage: (lang: L) =>
    pick(lang, {
      en: 'There is one more message.',
      hinglish: 'Ek aur sandesh hai.',
      hi: 'एक और संदेश है।',
    }),
};
