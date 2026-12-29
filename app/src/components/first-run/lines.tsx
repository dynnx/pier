import type { FilmLanguage } from "@/lib/first-run/films";

/* What the player in the window says. One line written for this page, not from the show. */
export type Idea = "yet" | "breakfast" | "eaten";
export type Word = [text: string, idea?: Idea, reading?: string];
export const LINE: Record<FilmLanguage, Word[]> = {
  ja: [["もう", "yet"], ["朝ごはん", "breakfast", "あさ"], ["食べた", "eaten", "た"], ["？"]],
  zh: [["你"], ["已经", "yet", "yǐjīng"], ["吃过", "eaten", "chīguo"], ["早饭", "breakfast", "zǎofàn"], ["了吗？"]],
  ko: [["아침", "breakfast"], [" "], ["벌써", "yet"], [" "], ["먹었어", "eaten"], ["?"]],
  es: [["¿"], ["Ya", "yet"], [" "], ["tomaste", "eaten"], [" el "], ["desayuno", "breakfast"], ["?"]],
  fr: [["Tu as "], ["déjà", "yet"], [" "], ["pris", "eaten"], [" ton "], ["petit-déjeuner", "breakfast"], [" ?"]],
  it: [["Hai "], ["già", "yet"], [" "], ["fatto", "eaten"], [" "], ["colazione", "breakfast"], ["?"]],
  de: [["Hast du "], ["schon", "yet"], [" etwas zum "], ["Frühstück", "breakfast"], [" "], ["gegessen", "eaten"], ["?"]],
  pt: [["Você "], ["já", "yet"], [" "], ["tomou", "eaten"], [" o "], ["café da manhã", "breakfast"], ["?"]],
  en: [["Have you "], ["eaten", "eaten"], [" "], ["breakfast", "breakfast"], [" "], ["yet", "yet"], ["?"]],
};
export const OWN: Record<string, string> = {
  ...Object.fromEntries(Object.entries(LINE).map(([k, l]) => [k, l.map((w) => w[0]).join("")])),
  pl: "Jadłeś już śniadanie?",
  tr: "Kahvaltını yaptın mı?",
  ru: "Ты уже завтракал?",
  ar: "هل تناولت فطورك؟",
  hi: "क्या तुमने नाश्ता कर लिया?",
  vi: "Ông ăn sáng chưa?",
  id: "Sudah sarapan belum?",
};
export const MEANS: Record<string, [yet: string, breakfast: string, eaten: string]> = {
  en: ["already, yet", "breakfast", "ate"],
  es: ["ya", "desayuno", "comió"],
  fr: ["déjà", "petit-déjeuner", "a mangé"],
  de: ["schon", "Frühstück", "gegessen"],
  pt: ["já", "café da manhã", "comeu"],
  it: ["già", "colazione", "mangiato"],
  pl: ["już", "śniadanie", "zjadł"],
  tr: ["çoktan", "kahvaltı", "yedi"],
  ru: ["уже", "завтрак", "съел"],
  ar: ["بالفعل", "فطور", "أكل"],
  hi: ["पहले ही", "नाश्ता", "खाया"],
  ja: ["もう", "朝ごはん", "食べた"],
  zh: ["已经", "早饭", "吃过"],
  ko: ["벌써", "아침밥", "먹었다"],
  vi: ["đã", "bữa sáng", "đã ăn"],
  id: ["sudah", "sarapan", "makan"],
};
export const COLOR: Record<Idea, string> = { yet: "transparent", breakfast: "#4ea1ff", eaten: "#ffb02e" };

export function Ruby({ word }: { word: Word }) {
  const [text, , reading] = word;
  if (!reading) return <>{text}</>;
  // Kana after the kanji needs no reading over it.
  const kana = text.match(/[\u3040-\u309f]+$/)?.[0] ?? "";
  return (
    <>
      <ruby>
        {text.slice(0, text.length - kana.length)}
        <rt className="select-none text-[0.46em] font-medium text-white/85">{reading}</rt>
      </ruby>
      {kana}
    </>
  );
}
