// Everything CareLoop says without asking the model: confirmations, lookups read back from the
// database, and the scripts for clinic calls. Written out in English, Hindi and Hinglish so a reply
// is fast, costs no model request, and can never state something the database did not return.
// Every line is kept short: one plain sentence, then one plain question.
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

// "tomorrow at 9:30 AM" / "kal 9:30 AM" for today and tomorrow, the full date for any other day.
export function sayWhen(iso: string, timeZone: string, lang: L): string {
  const date = new Date(iso);
  const day = localDate(timeZone, 0, date);
  if (day === localDate(timeZone) || day === localDate(timeZone, 1)) {
    const clock = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(date);
    const said = sayDay(day, timeZone, lang);
    return lang === 'en' ? `${said} at ${sayClock(clock, lang)}` : `${said} ${sayClock(clock, lang)}`;
  }
  if (lang === 'hi') return formatHindiDateTime(date, timeZone);
  const text = formatDateTime(date, timeZone);
  return lang === 'hinglish' ? text.replace(' at ', ' ko ') : text;
}

// English only: "on Friday, December 26 at 6:00 PM", but plain "tomorrow at 6:00 PM".
function onDate(when: string): string {
  return /^(today|tomorrow)\b/.test(when) ? when : `on ${when}`;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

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

// How many doctors are named one by one.
const NAMED_AT_MOST = 3;

// Who can be seen. Up to three doctors are named; with more, only what they look after is listed,
// so nobody is read a register.
function availableDoctors(doctors: CompactDoctor[], lang: L): string {
  if (doctors.length > NAMED_AT_MOST) {
    const kinds = joinList([...new Set(doctors.map((d) => d.specialty))].slice(0, 8), lang);
    return pick(lang, {
      en: `We have doctors for ${kinds}.`,
      hinglish: `Hamare paas ${kinds} ke doctor hain.`,
      hi: `हमारे पास ${kinds} के डॉक्टर हैं।`,
    });
  }
  const list = joinList(
    doctors.map((d) =>
      pick(lang, {
        en: `${d.name} for ${d.specialty}`,
        hinglish: `${d.specialty} ke liye ${d.name}`,
        hi: `${d.specialty} के लिए ${d.name}`,
      })
    ),
    lang
  );
  return pick(lang, {
    en: `We have ${list}.`,
    hinglish: `Hamare paas ${list} hain.`,
    hi: `हमारे पास ${list} हैं।`,
  });
}

function whichDoctor(doctors: CompactDoctor[], lang: L): string {
  return doctors.length > NAMED_AT_MOST
    ? pick(lang, { en: 'Which one do you need?', hinglish: 'Kiske liye chahiye?', hi: 'किसके लिए चाहिए?' })
    : pick(lang, { en: 'Who would you like to see?', hinglish: 'Kisse milna hai?', hi: 'किससे मिलना है?' });
}

function noSuchSpecialty(asked: string | undefined, lang: L): string {
  if (!asked) return '';
  const specialty = asked.replace(/\s+(doctor|specialist)s?$/i, '');
  return pick(lang, {
    en: `No ${specialty} doctor right now. `,
    hinglish: `Abhi ${specialty} ke doctor nahi hain. `,
    hi: `अभी ${specialty} के डॉक्टर नहीं हैं। `,
  });
}

function statusLine(a: CompactAppointment, lang: L): string {
  if (a.status === 'CONFIRMED') {
    return pick(lang, { en: 'It is confirmed.', hinglish: 'Confirmed hai.', hi: 'कन्फ़र्म है।' });
  }
  return pick(lang, {
    en: 'The clinic has not confirmed it yet.',
    hinglish: 'Clinic ne abhi confirm nahi kiya.',
    hi: 'क्लिनिक ने अभी कन्फ़र्म नहीं किया।',
  });
}

function appointmentLine(a: CompactAppointment, lang: L): string {
  const when = sayWhen(a.appointmentDate, a.timezone, lang);
  return pick(lang, {
    en: `${a.serviceName} with ${a.doctorName} ${onDate(when)}`,
    hinglish: `${a.doctorName} ke saath ${a.serviceName}, ${when}`,
    hi: `${a.doctorName} के साथ ${a.serviceName}, ${when}`,
  });
}

// The read-back is built here rather than by the model, so it always matches what will be saved:
// the doctor, the visit and the time, then one short question.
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
  const { serviceName: service, doctorName: doctor } = payload;

  if (lang === 'hi') {
    const time = sameClock ? when : `${when}, क्लिनिक के समय के अनुसार`;
    const question = {
      BOOK: 'बुक कर दूँ?',
      RESCHEDULE: 'अपॉइंटमेंट इस समय पर बदल दूँ?',
      CANCEL: 'यह अपॉइंटमेंट कैंसल कर दूँ?',
    }[pending.action];
    return `${doctor} के साथ ${service}, ${time}। ${question}`;
  }
  if (lang === 'hinglish') {
    const time = sameClock ? when : `${when}, clinic ke time ke hisaab se`;
    const question = {
      BOOK: 'Book kar doon?',
      RESCHEDULE: 'Appointment is time par badal doon?',
      CANCEL: 'Yeh appointment cancel kar doon?',
    }[pending.action];
    return `${doctor} ke saath ${service}, ${time}. ${question}`;
  }
  const time = sameClock ? when : `${when}, clinic time`;
  if (pending.action === 'BOOK') return `${service} with ${doctor} ${onDate(time)}. Shall I book it?`;
  if (pending.action === 'RESCHEDULE') return `Move your ${service} with ${doctor} to ${time}?`;
  return `Cancel your ${service} with ${doctor} ${onDate(time)}?`;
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
          en: `${asked} is not free. ${view.doctorName} has ${times} ${day}. Which one?`,
          hinglish: `${asked} khaali nahi hai. ${view.doctorName} ke paas ${day} ${times} hain. Kaunsa?`,
          hi: `${asked} खाली नहीं है। ${view.doctorName} के पास ${day} ${times} हैं। कौन सा?`,
        });
      }
      // "Dr. Rao, Diabetology, is free tomorrow at ..." when the patient asked for a kind of doctor.
      const who = view.doctorSpecialty ? `${view.doctorName}, ${view.doctorSpecialty},` : view.doctorName;
      return pick(lang, {
        en: `${who} is free ${day} at ${times}. Which time?`,
        hinglish: `${who} ${day} ${times} par available hain. Kaunsa time?`,
        hi: `${who} ${day} ${times} पर उपलब्ध हैं। कौन सा समय?`,
      });
    }
    case 'NO_SLOTS': {
      const day = onDay(sayDay(view.date, view.timezone, lang), lang);
      const none = pick(lang, {
        en: `${view.doctorName} has nothing free ${day}.`,
        hinglish: `${view.doctorName} ke paas ${day} koi time khaali nahi hai.`,
        hi: `${view.doctorName} के पास ${day} कोई समय खाली नहीं है।`,
      });
      if (!view.nextDate || !view.nextTimes?.length) {
        return (
          `${none} ` +
          pick(lang, {
            en: 'Nothing in the next two weeks either. Shall I ask the clinic to call you?',
            hinglish: 'Agle do hafton mein bhi nahi. Clinic se aapko call karne ko kahoon?',
            hi: 'अगले दो हफ़्तों में भी नहीं। क्लिनिक से आपको कॉल करने को कहूँ?',
          })
        );
      }
      const nextDay = onDay(sayDay(view.nextDate, view.timezone, lang), lang);
      const times = joinList(view.nextTimes.map((t) => sayClock(t, lang)), lang);
      return (
        `${none} ` +
        pick(lang, {
          en: `The next is ${nextDay} at ${times}. Which one?`,
          hinglish: `Agla time ${nextDay} ${times} par hai. Kaunsa?`,
          hi: `अगला समय ${nextDay} ${times} पर है। कौन सा?`,
        })
      );
    }
    case 'CHOOSE_DOCTOR': {
      const lead = view.notFound
        ? pick(lang, {
            en: `No doctor called ${view.notFound} here. `,
            hinglish: `${view.notFound} naam ke doctor yahan nahi hain. `,
            hi: `${view.notFound} नाम के डॉक्टर यहाँ नहीं हैं। `,
          })
        : noSuchSpecialty(view.noSpecialty, lang);
      // With many doctors and nothing to go on, ask; do not recite the list.
      if (!lead && view.doctors.length > NAMED_AT_MOST) {
        return pick(lang, {
          en: 'Which doctor, or what is it for?',
          hinglish: 'Kis doctor se milna hai, ya kis takleef ke liye?',
          hi: 'किस डॉक्टर से मिलना है, या किस तकलीफ़ के लिए?',
        });
      }
      return `${lead}${availableDoctors(view.doctors, lang)} ${whichDoctor(view.doctors, lang)}`;
    }
    case 'NO_DOCTORS':
      return pick(lang, {
        en: 'No doctor is taking appointments right now. Anything else?',
        hinglish: 'Abhi koi doctor available nahi hain. Aur kuch?',
        hi: 'अभी कोई डॉक्टर उपलब्ध नहीं हैं। और कुछ?',
      });
    case 'CHOOSE_SERVICE': {
      const list = joinList(view.services.slice(0, 5), lang);
      return pick(lang, {
        en: `${view.doctorName} offers ${list}. Which one?`,
        hinglish: `${view.doctorName} ke paas ${list} hain. Kaunsa chahiye?`,
        hi: `${view.doctorName} के पास ${list} हैं। कौन सा चाहिए?`,
      });
    }
    case 'EXISTING_APPOINTMENT': {
      const line = appointmentLine(view.appointment, lang);
      return pick(lang, {
        en: `You already have ${line}. Move it, or book another?`,
        hinglish: `Aapka pehle se appointment hai: ${line}. Isse badalna hai, ya ek aur book karna hai?`,
        hi: `आपका पहले से अपॉइंटमेंट है: ${line}। इसे बदलना है, या एक और बुक करना है?`,
      });
    }
    case 'DOCTORS':
      return `${noSuchSpecialty(view.noSpecialty, lang)}${availableDoctors(view.doctors, lang)} ${whichDoctor(view.doctors, lang)}`;
    case 'CLINICS': {
      if (view.clinics.length === 0) {
        return pick(lang, {
          en: 'I could not find that clinic.',
          hinglish: 'Aisa koi clinic nahi mila.',
          hi: 'ऐसा कोई क्लिनिक नहीं मिला।',
        });
      }
      const list = joinList(
        view.clinics.slice(0, 4).map((c) => (c.city ? `${c.name}, ${c.city}` : c.name)),
        lang
      );
      return pick(lang, {
        en: `${view.clinics.length === 1 ? 'I found' : 'The clinics are'} ${list}. What do you need?`,
        hinglish: `Clinic hain ${list}. Kya jaanna hai?`,
        hi: `क्लिनिक हैं ${list}। क्या जानना है?`,
      });
    }
    case 'CLINIC_INFO': {
      const c = view.clinic;
      const hours = view.hours ? sayHours(view.hours, lang) : '';
      return pick(lang, {
        en: `${c.name} is at ${view.street}, ${c.city}. Phone ${c.phone}. ${hours ? `Doctors see patients ${hours}.` : ''}`,
        hinglish: `${c.name} ka address hai ${view.street}, ${c.city}. Phone ${c.phone}. ${hours ? `Doctor ${hours} milte hain.` : ''}`,
        hi: `${c.name} का पता है ${view.street}, ${c.city}। फ़ोन ${c.phone}। ${hours ? `डॉक्टर ${hours} मिलते हैं।` : ''}`,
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
        en: `${view.clinicName} offers ${list}. Shall I book one?`,
        hinglish: `${view.clinicName} mein ${list} hote hain. Koi book karoon?`,
        hi: `${view.clinicName} में ${list} होते हैं। कोई बुक करूँ?`,
      });
    }
    case 'APPOINTMENTS': {
      const [first, ...rest] = view.appointments;
      if (rest.length === 0) {
        return pick(lang, {
          en: `You have ${appointmentLine(first, lang)}. ${statusLine(first, lang)}`,
          hinglish: `Aapka appointment: ${appointmentLine(first, lang)}. ${statusLine(first, lang)}`,
          hi: `आपका अपॉइंटमेंट: ${appointmentLine(first, lang)}। ${statusLine(first, lang)}`,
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
        hinglish: `Aapke appointment hain: ${list}. Kaunsa ${verb} hai?`,
        hi: `आपके अपॉइंटमेंट हैं: ${list}। कौन सा ${verb} है?`,
      });
    }
    case 'NO_APPOINTMENTS':
      return pick(lang, {
        en: 'You have no upcoming appointments. Shall I book one?',
        hinglish: 'Aapka koi aane wala appointment nahi hai. Ek book karoon?',
        hi: 'आपका कोई आने वाला अपॉइंटमेंट नहीं है। एक बुक करूँ?',
      });
    case 'PREP':
      if (view.instructions) {
        return pick(lang, {
          en: `For ${view.serviceName}: ${view.instructions}`,
          hinglish: `${view.serviceName} ke liye: ${view.instructions}`,
          hi: `${view.serviceName} के लिए: ${view.instructions}`,
        });
      }
      return pick(lang, {
        en: `No preparation is noted for ${view.serviceName}. Shall I ask the clinic?`,
        hinglish: `${view.serviceName} ke liye koi taiyari nahi likhi hai. Clinic se pooch loon?`,
        hi: `${view.serviceName} के लिए कोई तैयारी नहीं लिखी है। क्लिनिक से पूछ लूँ?`,
      });
    case 'HEALTH_UPDATE_SAVED': {
      const clinic = view.clinicName;
      return (
        pick(lang, {
          en: `Noted for ${clinic ?? 'your clinic'}.`,
          hinglish: `${clinic ?? 'Aapke clinic'} ke liye note kar liya.`,
          hi: `${clinic ?? 'आपके क्लिनिक'} के लिए नोट कर लिया।`,
        }) +
        (view.questionSent
          ? pick(lang, {
              en: ' Your question has gone to the doctor.',
              hinglish: ' Aapka sawal doctor ko bhej diya.',
              hi: ' आपका सवाल डॉक्टर को भेज दिया।',
            })
          : '') +
        pick(lang, {
          en: ' If you feel worse, call the clinic or emergency services. Shall I book a visit?',
          hinglish: ' Tabiyat bigde toh clinic ya emergency ko call karein. Appointment book karoon?',
          hi: ' तबीयत बिगड़े तो क्लिनिक या इमरजेंसी को कॉल करें। अपॉइंटमेंट बुक करूँ?',
        })
      );
    }
    case 'QUESTION_SENT':
      return pick(lang, {
        en: `I cannot answer medical questions, so I have sent yours to ${view.clinicName ?? 'the clinic'}. They will call you with the answer. Anything else?`,
        hinglish: `Medical sawal ka jawab main nahi de sakti. Aapka sawal ${view.clinicName ?? 'clinic'} ko bhej diya hai; jawab ke liye call aayega. Aur kuch?`,
        hi: `चिकित्सा के सवाल का जवाब मैं नहीं दे सकती। आपका सवाल ${view.clinicName ?? 'क्लिनिक'} को भेज दिया है; जवाब के लिए कॉल आएगा। और कुछ?`,
      });
    case 'STAFF_REQUEST_SENT':
      return pick(lang, {
        en: `I have asked ${view.clinicName ?? 'the clinic'} staff to contact you. Nobody is on the line yet. Anything else?`,
        hinglish: `${view.clinicName ?? 'Clinic'} staff ko aapse sampark karne ko keh diya hai. Abhi koi line par nahi hai. Aur kuch?`,
        hi: `${view.clinicName ?? 'क्लिनिक'} स्टाफ़ को आपसे संपर्क करने को कह दिया है। अभी कोई लाइन पर नहीं है। और कुछ?`,
      });
    case 'SLOT_NOT_OFFERED':
      return pick(lang, {
        en: 'That time is not free. Pick one I mentioned, or name another day.',
        hinglish: 'Woh time khaali nahi hai. Bataye hue time mein se chuniye, ya koi aur din bataiye.',
        hi: 'वह समय खाली नहीं है। बताए हुए समय में से चुनिए, या कोई और दिन बताइए।',
      });
    case 'ASK_DATE':
      return pick(lang, {
        en: `Which day for ${view.doctorName}?`,
        hinglish: `${view.doctorName} se kis din milna hai?`,
        hi: `${view.doctorName} से किस दिन मिलना है?`,
      });
    default:
      return null;
  }
}

// --- Fixed lines ---

export const say = {
  greeting: (name: string, lang: L) =>
    pick(lang, {
      en: `Hello ${name}, CareLoop here. How can I help?`,
      hinglish: `Namaste ${name}, CareLoop. Bataiye, kya madad chahiye?`,
      hi: `नमस्ते ${name}, केयरलूप। बताइए, क्या मदद चाहिए?`,
    }),
  help: (lang: L) =>
    pick(lang, {
      en: 'I can book, move or cancel visits, give clinic details, and pass your updates or questions to the doctor. What do you need?',
      hinglish: 'Main appointment book, change ya cancel kar sakti hoon, clinic ki jaankari de sakti hoon, aur aapki baat doctor tak pahuncha sakti hoon. Kya chahiye?',
      hi: 'मैं अपॉइंटमेंट बुक, बदल या कैंसल कर सकती हूँ, क्लिनिक की जानकारी दे सकती हूँ, और आपकी बात डॉक्टर तक पहुँचा सकती हूँ। क्या चाहिए?',
    }),
  welcome: (lang: L) =>
    pick(lang, {
      en: 'You are welcome. Anything else?',
      hinglish: 'Koi baat nahi. Aur kuch?',
      hi: 'कोई बात नहीं। और कुछ?',
    }),
  anythingElse: (lang: L) =>
    pick(lang, {
      en: 'Anything else?',
      hinglish: 'Aur kuch madad chahiye?',
      hi: 'और कुछ मदद चाहिए?',
    }),
  goodbye: (name: string, lang: L) =>
    pick(lang, {
      en: `Take care, ${name}. Goodbye.`,
      hinglish: `Apna dhyan rakhiye, ${name}. Namaste.`,
      hi: `अपना ध्यान रखिए, ${name}। नमस्ते।`,
    }),
  didNotCatch: (awaitingYesNo: boolean, lang: L) =>
    pick(lang, {
      en: `Sorry, I missed that. ${awaitingYesNo ? 'Yes or no?' : 'Please say it again.'}`,
      hinglish: `Maaf kijiye, sunai nahi diya. ${awaitingYesNo ? 'Haan ya nahi?' : 'Dobara boliye.'}`,
      hi: `माफ़ कीजिए, सुनाई नहीं दिया। ${awaitingYesNo ? 'हाँ या नहीं?' : 'दोबारा बोलिए।'}`,
    }),
  declined: (lang: L) =>
    pick(lang, {
      en: 'Okay, I have not changed anything. Anything else?',
      hinglish: 'Theek hai, kuch nahi badla. Aur kuch?',
      hi: 'ठीक है, कुछ नहीं बदला। और कुछ?',
    }),
  confirmationExpired: (lang: L) =>
    pick(lang, {
      en: 'That took too long. Please tell me the details again.',
      hinglish: 'Der ho gayi. Appointment ki details dobara bataiye.',
      hi: 'देर हो गई। अपॉइंटमेंट की जानकारी दोबारा बताइए।',
    }),
  booked: (p: { service: string; doctor: string; clinic: string; when: string }, lang: L) =>
    pick(lang, {
      // The details were read back a moment ago, so only the time is said again.
      en: `Done. Your visit ${onDate(p.when)} is saved. The clinic will confirm it.`,
      hinglish: `Ho gaya, ${p.when} ka appointment save ho gaya. Clinic confirm karega.`,
      hi: `हो गया, ${p.when} का अपॉइंटमेंट दर्ज हो गया। क्लिनिक कन्फ़र्म करेगा।`,
    }),
  rescheduled: (p: { when: string }, lang: L) =>
    pick(lang, {
      en: `Done. Your appointment is moved to ${p.when}. The clinic will confirm it.`,
      hinglish: `Ho gaya. Appointment ${p.when} par shift ho gaya. Clinic confirm karega.`,
      hi: `हो गया। अपॉइंटमेंट ${p.when} पर बदल दिया। क्लिनिक कन्फ़र्म करेगा।`,
    }),
  cancelled: (p: { service: string; clinic: string }, lang: L) =>
    pick(lang, {
      en: `Done. Your ${p.service} appointment is cancelled.`,
      hinglish: `Ho gaya. Aapka ${p.service} appointment cancel ho gaya.`,
      hi: `हो गया। आपका ${p.service} अपॉइंटमेंट कैंसल हो गया।`,
    }),
  slotTaken: (times: string[], lang: L) =>
    times.length > 0
      ? pick(lang, {
          en: `That slot just went. Free now: ${joinList(times, lang)}. Which one?`,
          hinglish: `Woh slot abhi bhar gaya. Ab ${joinList(times, lang)} khaali hain. Kaunsa?`,
          hi: `वह स्लॉट अभी भर गया। अब ${joinList(times, lang)} खाली हैं। कौन सा?`,
        })
      : pick(lang, {
          en: 'That slot just went, and nothing else is free that day. Another day?',
          hinglish: 'Woh slot abhi bhar gaya, aur us din kuch khaali nahi. Koi aur din dekhoon?',
          hi: 'वह स्लॉट अभी भर गया, और उस दिन कुछ खाली नहीं। कोई और दिन देखूँ?',
        }),
  actionFailed: (lang: L) =>
    pick(lang, {
      en: 'That did not save, so nothing changed. I have told the clinic. Try another time?',
      hinglish: 'Save nahi ho paya, kuch nahi badla. Clinic ko bata diya hai. Koi aur time try karein?',
      hi: 'दर्ज नहीं हो पाया, कुछ नहीं बदला। क्लिनिक को बता दिया है। कोई और समय आज़माएँ?',
    }),
  cannotThinkNow: (lang: L) =>
    pick(lang, {
      en: 'Sorry, I cannot take new requests for a little while. Please try again shortly.',
      hinglish: 'Maaf kijiye, abhi thodi der naye request nahi le pa rahi. Thodi der baad try karein.',
      hi: 'माफ़ कीजिए, अभी थोड़ी देर नए अनुरोध नहीं ले पा रही। थोड़ी देर बाद कोशिश करें।',
    }),
  couldNotComplete: (lang: L) =>
    pick(lang, {
      en: 'Sorry, I did not get that. Could you say it another way?',
      hinglish: 'Maaf kijiye, samajh nahi aaya. Doosre tareeke se boliye?',
      hi: 'माफ़ कीजिए, समझ नहीं आया। दूसरे तरीके से बोलिए?',
    }),
  outboundIdentity: (p: { clinic: string; name: string }, lang: L) =>
    pick(lang, {
      en: `Hello, CareLoop calling from ${p.clinic}. Am I speaking with ${p.name}?`,
      hinglish: `Namaste, ${p.clinic} se CareLoop. Kya meri baat ${p.name} se ho rahi hai?`,
      hi: `नमस्ते, ${p.clinic} से केयरलूप। क्या मेरी बात ${p.name} से हो रही है?`,
    }),
  identityRetry: (p: { clinic: string; name: string }, lang: L) =>
    pick(lang, {
      en: `This is CareLoop from ${p.clinic}, with a message for ${p.name}. Is that you? Yes or no?`,
      hinglish: `Main ${p.clinic} se CareLoop hoon, ${p.name} ke liye sandesh hai. Kya aap hi hain? Haan ya nahi?`,
      hi: `मैं ${p.clinic} से केयरलूप हूँ, ${p.name} के लिए संदेश है। क्या आप ही हैं? हाँ या नहीं?`,
    }),
  wrongPerson: (lang: L) =>
    pick(lang, {
      en: 'Sorry to disturb you. Goodbye.',
      hinglish: 'Pareshani ke liye maafi. Namaste.',
      hi: 'परेशानी के लिए माफ़ी। नमस्ते।',
    }),
  nothingWaiting: (clinicCall: { name: string }, lang: L) =>
    pick(lang, {
      en: `Hello ${clinicCall.name}, CareLoop here. No message is waiting for you. Goodbye.`,
      hinglish: `Namaste ${clinicCall.name}, CareLoop. Abhi koi sandesh baaki nahi hai. Namaste.`,
      hi: `नमस्ते ${clinicCall.name}, केयरलूप। अभी कोई संदेश बाकी नहीं है। नमस्ते।`,
    }),
  // Who a message is from when no doctor is named. The clinic's own name was said as the call opened.
  theClinic: (lang: L) => pick(lang, { en: 'the clinic', hinglish: 'Clinic', hi: 'क्लिनिक' }),
  instruction: (p: { from: string; message: string }, lang: L) =>
    pick(lang, {
      en: `Message from ${p.from}: ${p.message}`,
      hinglish: `${p.from} ka sandesh: ${p.message}`,
      hi: `${p.from} का संदेश: ${p.message}`,
    }),
  doctorReply: (p: { from: string; question: string; message: string }, lang: L) =>
    p.question
      ? pick(lang, {
          en: `You asked: ${p.question} ${capital(p.from)} says: ${p.message}`,
          hinglish: `Aapne poocha tha: ${p.question} ${p.from} ka jawab: ${p.message}`,
          hi: `आपने पूछा था: ${p.question} ${p.from} का जवाब: ${p.message}`,
        })
      : pick(lang, {
          en: `${capital(p.from)} replied to your question: ${p.message}`,
          hinglish: `Aapke sawal par ${p.from} ka jawab: ${p.message}`,
          hi: `आपके सवाल पर ${p.from} का जवाब: ${p.message}`,
        }),
  comprehensionCheck: (lang: L) =>
    pick(lang, {
      en: 'Did you understand, or shall I repeat it?',
      hinglish: 'Samajh aa gaya, ya dobara bataoon?',
      hi: 'समझ आ गया, या दोबारा बताऊँ?',
    }),
  comprehensionRecheck: (lang: L) =>
    pick(lang, {
      en: 'Sorry, I missed that. Did you understand, or shall I repeat it?',
      hinglish: 'Maaf kijiye, sunai nahi diya. Samajh aa gaya, ya dobara bataoon?',
      hi: 'माफ़ कीजिए, सुनाई नहीं दिया। समझ आ गया, या दोबारा बताऊँ?',
    }),
  repeating: (lang: L) => pick(lang, { en: 'Sure.', hinglish: 'Zaroor.', hi: 'ज़रूर।' }),
  acknowledged: (lang: L) =>
    pick(lang, {
      en: 'Thank you. I have told the clinic.',
      hinglish: 'Shukriya. Clinic ko bata diya hai.',
      hi: 'धन्यवाद। क्लिनिक को बता दिया है।',
    }),
  askWhatIsUnclear: (lang: L) =>
    pick(lang, {
      en: 'What is unclear? I will pass it to the clinic.',
      hinglish: 'Kya samajh nahi aaya? Main clinic tak pahuncha doongi.',
      hi: 'क्या समझ नहीं आया? मैं क्लिनिक तक पहुँचा दूँगी।',
    }),
  clarificationSent: (lang: L) =>
    pick(lang, {
      en: 'I have sent your question to the clinic. They will get back to you.',
      hinglish: 'Aapka sawal clinic ko bhej diya hai. Wahan se jawab aayega.',
      hi: 'आपका सवाल क्लिनिक को भेज दिया है। वहाँ से जवाब आएगा।',
    }),
  reminder: (
    p: { service: string; doctor: string; clinic: string; when: string; prep: string },
    lang: L
  ) =>
    pick(lang, {
      en: `A reminder: ${p.service} with ${p.doctor} ${onDate(p.when)}.${p.prep ? ` Please note: ${p.prep}` : ''} Will you come?`,
      hinglish: `Yaad dilana tha: ${p.doctor} ke saath ${p.service}, ${p.when}.${p.prep ? ` Clinic ne kaha hai: ${p.prep}` : ''} Kya aap aayenge?`,
      hi: `याद दिलाना था: ${p.doctor} के साथ ${p.service}, ${p.when}।${p.prep ? ` क्लिनिक ने कहा है: ${p.prep}` : ''} क्या आप आएँगे?`,
    }),
  reminderYes: (lang: L) =>
    pick(lang, {
      en: 'Good, noted.',
      hinglish: 'Achha, note kar liya.',
      hi: 'अच्छा, नोट कर लिया।',
    }),
  reminderRecheck: (lang: L) =>
    pick(lang, {
      en: 'Sorry, I missed that. Will you come?',
      hinglish: 'Maaf kijiye, sunai nahi diya. Kya aap aayenge?',
      hi: 'माफ़ कीजिए, सुनाई नहीं दिया। क्या आप आएँगे?',
    }),
  reminderPassedOn: (lang: L) =>
    pick(lang, {
      en: 'Okay, I have told the clinic. Your appointment is not changed yet; they will contact you.',
      hinglish: 'Theek hai, clinic ko bata diya. Appointment abhi badla nahi hai; clinic sampark karega.',
      hi: 'ठीक है, क्लिनिक को बता दिया। अपॉइंटमेंट अभी बदला नहीं है; क्लिनिक संपर्क करेगा।',
    }),
  followUpIntro: (p: { from: string; count: number }, lang: L) =>
    pick(lang, {
      en: `${capital(p.from)} asked how you are doing. ${p.count === 1 ? 'One quick question.' : `${p.count} quick questions.`}`,
      hinglish: `${p.from} ne aapka haal poocha hai. ${p.count === 1 ? 'Ek chhota sawal.' : `${p.count} chhote sawal.`}`,
      hi: `${p.from} ने आपका हाल पूछा है। ${p.count === 1 ? 'एक छोटा सवाल।' : `${p.count} छोटे सवाल।`}`,
    }),
  followUpAnythingElse: (lang: L) =>
    pick(lang, {
      en: 'Thank you. Anything else for the doctor?',
      hinglish: 'Shukriya. Doctor ko aur kuch batana hai?',
      hi: 'धन्यवाद। डॉक्टर को और कुछ बताना है?',
    }),
  followUpDone: (lang: L) =>
    pick(lang, {
      en: 'Thank you. I have shared your answers with the clinic.',
      hinglish: 'Shukriya. Aapke jawab clinic ko bhej diye hain.',
      hi: 'धन्यवाद। आपके जवाब क्लिनिक को भेज दिए हैं।',
    }),
  oneMoreMessage: (lang: L) =>
    pick(lang, {
      en: 'There is one more message.',
      hinglish: 'Ek aur sandesh hai.',
      hi: 'एक और संदेश है।',
    }),
};
