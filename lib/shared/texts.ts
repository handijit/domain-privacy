// Every sentence a user reads, in Turkish, in one place. A program passes `texts` to replace any
// of them; `{name}` marks a value filled in. The package ships no legal text: the notice and
// consent wordings are the business's own (`notices.publish`).

const PRIVACY_TEXTS = {
  errors: {
    invalid: "İşaretli alanları düzeltin.",
    noticeNotFound: "Metin bulunamadı; listeyi yenileyip yeniden seçin.",
    revisionNotFound:
      "Metnin bu sürümü bulunamadı; metni yeniden açıp son sürümü seçin.",
    ruleNotFound: "Saklama kuralı bulunamadı; listeyi yenileyip yeniden seçin.",
    runNotFound: "İmha kaydı bulunamadı.",
    kindFixed:
      "Bu kodla yayımlanmış bir {kind} var; türü sonradan değiştirilemez. Başka bir kod seçin.",
    notGiven:
      "Kişinin geçerli bir açık rızası yok; geri çekilecek bir rıza bulunmuyor.",
    notConsent:
      "Bu bir aydınlatma metni; geri çekilecek bir rıza yok. Açık rıza metnini seçin.",
    cleanupBusy:
      "İmha edilen kayıtların izi dosyadan henüz temizlenemedi; dosya başka bir işlemde açık. Birazdan yeniden deneyin.",
  },
  fields: {
    required: "Bu alan zorunlu.",
    tooLong: "En çok {max} karakter olabilir.",
    invalidChoice: "Listedeki seçeneklerden birini seçin.",
    invalidCode:
      "Kod küçük harf, rakam, tire, alt çizgi ya da noktadan oluşmalı (en çok {max} karakter).",
    invalidDate: "Tarihi kontrol edin.",
    invalidRecord: "Kayıt tanınmadı; listeden yeniden seçin.",
    invalidRange: "1 ile {max} arasında bir tam sayı girin.",
    invalidOffset: "0 ya da daha büyük bir tam sayı girin.",
    tooMany: "Bir seferde en çok {max} kayıt olabilir.",
    future: "İleri bir tarih kaydedilemez.",
    effectiveBeforeLast:
      "Yürürlük tarihi önceki sürümün yürürlük tarihinden ({date}) önce olamaz.",
    beforeConsent: "Geri çekme tarihi rızanın verildiği tarihten önce olamaz.",
    noticeDecision:
      'Aydınlatma metni için yalnız "bilgilendirildi" kaydedilir; onay ya da ret açık rıza metniyle alınır.',
    consentDecision:
      'Açık rıza metni için "verdi", "vermedi" ya da "geri çekti" kaydedilir.',
    invalidEvidence: "Kanıt dosyası tanınmadı; dosyayı yeniden ekleyin.",
    representativeRequired:
      "Kişi kendi adına yanıt veremez; adına yanıt veren yakınını seçin.",
    representativeNotAllowed:
      "Seçilen yakın bu kişi adına rıza veremez; rıza verebilen bir yakını seçin.",
    representativeInvalid: "Kişi adına yanıt veren tanınmadı; yeniden seçin.",
    itemTwice: "Bu kayıt listede iki kez var.",
    noAnonymize: "Bu kayıt türü anonimleştirilemez; silmeyi seçin.",
    legalBasis:
      "Saklama süresinin dayanağını yazın (kanun ve madde ya da kurum politikası).",
  },
  kinds: { notice: "aydınlatma metni", consent: "açık rıza metni" },
  decisions: {
    acknowledged: "Bilgilendirildi",
    given: "Rıza verdi",
    refused: "Rıza vermedi",
    withdrawn: "Rızasını geri çekti",
    lapsed: "Yeniden sorulmalı (birleştirilen kartlar çelişiyor)",
  },
  channels: {
    signature: "İmza",
    paper: "Islak imza taraması",
    verbal: "Sözlü beyan",
  },
  methods: { delete: "Silme", anonymize: "Anonimleştirme" },
  reasons: {
    retention: "Saklama süresi doldu",
    request: "İlgili kişinin talebi",
  },
  outcomes: {
    done: "İmha edildi",
    blocked: "İmha edilemedi",
    already: "Daha önce imha edilmiş",
    missing: "Kayıt bulunamadı",
  },
  holds: {
    open_balance:
      "Hesabında {amount} açık bakiye var; hesap kapanmadan imha edilemez.",
    legal_retention:
      "Saklanması zorunlu kaydı var; {until} tarihinden önce imha edilemez (dayanak: {basis}).",
    not_due:
      "Saklama süresi {until} tarihinde doluyor; daha önce imha edilemez (dayanak: {basis}).",
    no_rule:
      "Bu kaydın saklama süresi işlemiyor ya da kuralı yok; süre dolduğu gerekçesiyle imha edilemez.",
    unclaimed:
      "Program bu kayda bağlı {records} için imhayı henüz bilmiyor; yarım kalmasın diye imha başlamadı. Han Dijit'i arayın.",
    /** One kind of the rows in `{records}`: "3 randevu". */
    unclaimedRows: "{count} {name}",
    /** The word of a table the program gave no name. */
    unnamed: "kayıt",
  },
};

type PrivacyTexts = typeof PRIVACY_TEXTS;

/** A program's replacements: any group, any sentence. */
type PrivacyTextOverrides = {
  [Group in keyof PrivacyTexts]?: Partial<PrivacyTexts[Group]>;
};

/** The module's words with a program's replacements over them. */
const mergePrivacyTexts = (
  overrides: PrivacyTextOverrides = {}
): PrivacyTexts => {
  const merged: Record<string, Record<string, string>> = {};
  for (const [group, words] of Object.entries(PRIVACY_TEXTS))
    merged[group] = {
      ...words,
      ...(overrides[group as keyof PrivacyTexts] as Record<string, string>),
    };
  return merged as PrivacyTexts;
};

/** A sentence with its `{name}` marks filled in; a mark without a value stays as it is. */
const fillText = (
  template: string,
  values: Readonly<Record<string, string | number>> = {}
): string =>
  template.replace(/\{(\w+)\}/g, (mark, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : mark
  );

export { fillText, mergePrivacyTexts, PRIVACY_TEXTS };
export type { PrivacyTextOverrides, PrivacyTexts };
