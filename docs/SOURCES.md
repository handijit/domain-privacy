# Sources of the legal figures

Read from the official texts on 2026-12-22. `KVKK_FIGURES` carries the figures and this date. They
are offered to a screen; the package applies none of them by itself, except that a program cannot
set a periodic destruction interval above six months.

| Figure or rule                                                                                                           | Where it is used                                                         | Source                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The interval between periodic destructions is at most 6 months                                                           | `periodicDestructionMaxMonths`, the limit of `periodicIntervalMonths`    | [Destruction regulation][imha] (Kişisel Verilerin Silinmesi, Yok Edilmesi veya Anonim Hale Getirilmesi Hakkında Yönetmelik, Official Gazette 28.10.2017/30224), art. 11(1)-(2) |
| A business that has no duty to write a retention policy destroys within 3 months of the duty arising                     | `withoutPolicyMaxMonths`, the default interval                           | Destruction regulation, art. 11(3)                                                                                                                                             |
| Destruction is recorded, and the records are kept at least 3 years                                                       | `destructionRecordMinYears`; `privacy_destruction` rows have no deletion | Destruction regulation, art. 7(3)                                                                                                                                              |
| A person's request is concluded within 30 days; it is refused with its reason while the conditions for processing remain | `requestResponseDays`; a hold's sentence                                 | [KVKK (6698)][kvkk] art. 13(2); destruction regulation, art. 12(1)                                                                                                             |
| What deleting, destroying and anonymising mean                                                                           | `DISPOSAL_METHODS`                                                       | Destruction regulation, art. 8, 9, 10                                                                                                                                          |
| The notice and the explicit consent are done separately; the business proves that it informed                            | `NOTICE_KINDS`, the wording and proof kept with each decision            | [Notice communiqué][teblig] (Official Gazette 10.03.2018), art. 5(1)(e)-(f); KVKK art. 10, 11                                                                                  |
| Books and documents: 5 years from the calendar year after the one they belong to                                         | `taxDocumentYears`, `countFrom: "year_end"`                              | [Tax procedure law (213)][vuk], art. 253                                                                                                                                       |
| A merchant's books and documents: 10 years from the end of the calendar year                                             | `commercialDocumentYears`                                                | [Commercial code (6102)][ttk], art. 82(5)-(6)                                                                                                                                  |
| A deceased person's health data: at least 30 years                                                                       | `deceasedHealthDataMinYears`                                             | [Personal health data regulation][saglik], art. 11(2)                                                                                                                          |

## Not verified, so not in the package

- **How long a practice or a clinic keeps a patient's file.** No official text that gives one period
  for every kind of private practice was found. The user writes the rule and its basis
  (`retention.save`); there is no rule until then.
- **The age from which a child consents on their own.** The civil code (4721, art. 13-16) speaks of
  discernment, not of an age, and KVKK names none. The engine's `representation` port decides.

[imha]: https://www.mevzuat.gov.tr/anasayfa/MevzuatFihristDetayIframe?MevzuatTur=7&MevzuatNo=24038&MevzuatTertip=5
[kvkk]: https://www.mevzuat.gov.tr/mevzuatmetin/1.5.6698.pdf
[teblig]: https://www.resmigazete.gov.tr/eskiler/2018/03/20180310-5.htm
[vuk]: https://www.mevzuat.gov.tr/anasayfa/MevzuatFihristDetayIframe?MevzuatTur=1&MevzuatNo=213&MevzuatTertip=4
[ttk]: https://www.mevzuat.gov.tr/anasayfa/MevzuatFihristDetayIframe?MevzuatTur=1&MevzuatNo=6102&MevzuatTertip=5
[saglik]: https://www.mevzuat.gov.tr/anasayfa/MevzuatFihristDetayIframe?MevzuatTur=7&MevzuatNo=32610&MevzuatTertip=5
