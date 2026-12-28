// Everything the bot says.
const S = {
  askPhone: 'Assalomu alaykum! Ro‘yxatdan o‘tish uchun pastdagi tugma orqali telefon raqamingizni yuboring.',
  sharePhone: '📱 Telefon raqamimni yuborish',
  ownPhone: 'Iltimos, tugmani bosib o‘zingizning raqamingizni yuboring.',
  askName: 'Ism va familiyangizni yozing:',
  badName: 'Ism va familiyangizni to‘liq yozing, masalan: Ali Valiyev.',
  askClass: 'Sinfingizni tanlang:',
  registered: '✅ Ro‘yxatdan o‘tdingiz: {name}, {class}-sinf.',
  pending: '⏳ Arizangiz o‘qituvchiga yuborildi. Tasdiqlangach, xabar olasiz.',
  approved: '✅ O‘qituvchi sizni tasdiqladi. Endi botdan foydalanishingiz mumkin.',
  blocked: 'Sizga botdan foydalanishga ruxsat berilmagan. O‘qituvchiga murojaat qiling.',
  homework: '📚 Uy vazifalari', tests: '📝 Testlar', profile: '👤 Profil',
  menu: 'Kerakli bo‘limni tanlang.',
  chooseSubject: 'Fanni tanlang:',
  noHomework: 'Hozircha uy vazifasi yo‘q.',
  chooseHomework: '{subject} — vazifani tanlang:',
  due: 'Muddat', teacher: 'O‘qituvchi', grade: 'Baho', comment: 'Izoh',
  st_new: 'topshirilmagan', st_draft: 'yakunlanmagan', st_submitted: 'topshirilgan', st_graded: 'baholangan',
  sendAnswer: '📤 Javob yuborish',
  collect: '«{title}» uchun javob.\nRasm yoki fayllarni birin-ketin yuboring, hammasi bitta javobga qo‘shiladi. Matn ham yozishingiz mumkin.\nXato yuborsangiz «🗑 Oxirgisini o‘chirish» tugmasini bosing.\nTugagach «✅ Tayyor» tugmasini bosing.',
  done: '✅ Tayyor', clear: '🗑 Oxirgisini o‘chirish', back: '⬅️ Orqaga',
  saved: '📎 Saqlandi. Jami fayllar: {n}. Yana yuboring yoki «✅ Tayyor» bosing.',
  noteSaved: '📝 Matn qo‘shildi.',
  nothingYet: 'Hali hech narsa yubormadingiz.',
  submitted: '✅ «{title}» topshirildi. Fayllar: {n}.',
  submittedLate: '⚠️ Muddatdan keyin topshirildi.',
  deletedLast: '🗑 Oxirgi yuborganingiz o‘chirildi. Qolgan fayllar: {n}.',
  nothingToDelete: 'O‘chiradigan narsa yo‘q.',
  homeworkGone: 'Bu vazifa o‘chirilgan.',
  alreadyGraded: 'Bu vazifa allaqachon baholangan.',
  whichHomework: 'Bu fayllar qaysi vazifa uchun?',
  noOpenHomework: 'Javob kutayotgan vazifa yo‘q.',
  tooBig: '⚠️ Fayl 20 MB dan katta. Kichikroq qilib yuboring.',
  failed: '⚠️ Faylni saqlab bo‘lmadi, qayta yuboring.',
  newHomework: '📚 Yangi uy vazifasi',
  reminder: '⏰ Eslatma: bu vazifani hali topshirmadingiz.',
  teacherComment: '💬 «{title}» bo‘yicha o‘qituvchi izohi:\n{comment}',
  welcome: 'Chortoq maktabi botiga xush kelibsiz! 📚\nBu yerda uy vazifalarini olasiz, javob yuborasiz va test yechasiz.',
  graded: '⭐ «{title}» baholandi: {grade}',
  newTest: '📝 Yangi test: {title}\nSavollar: {count}{extra}\nHavola faqat siz uchun — boshqalarga bermang.',
  minutes: 'Vaqt: {n} daqiqa',
  startTest: 'Testni boshlash',
  noTests: 'Hozircha test yo‘q.',
  yourTests: 'Testlaringiz:',
  retake: '🔄 «{title}» testini qayta yechishingiz mumkin. Havola faqat siz uchun.',
  closed: 'yopilgan',
  testDone: '✅ «{title}» yakunlandi. Natija: {score}/{max}',
  testDoneHidden: '✅ «{title}» yakunlandi. Javoblaringiz o‘qituvchiga yuborildi.',
  profileText: '👤 {name}\nSinf: {class}\nTelefon: {phone}',
};

export const t = (key, vars = {}) => S[key].replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');

/** Which menu button was pressed. */
// Keyboards already on students' screens may still show an older label.
const OLD_LABELS = { '🗑 O‘chirish': 'clear' };
export const buttonKey = (text) =>
  OLD_LABELS[text] ?? ['homework', 'tests', 'profile', 'done', 'clear', 'back'].find((k) => S[k] === text);
