# Data

Everything the app looks up comes from open files of the Korean government, downloaded from
[data.go.kr](https://www.data.go.kr) on 26 December 2026. `scripts/build-data.mjs` turns them into the three compact files the
page loads. The raw files (about 240 MB) are not in this repository.

| File name used by the build | Dataset on data.go.kr | Version | Rows | Terms |
| --- | --- | --- | ---: | --- |
| `usjnt_taboo.csv` | [15089525](https://www.data.go.kr/data/15089525/fileData.do) combinations that must not be used together | 2026-07-31 | 512,464 | KOGL type 1 |
| `dose_caution.csv` | [15089533](https://www.data.go.kr/data/15089533/fileData.do) daily limits | 2026-07-21 | 6,534 | KOGL type 1 |
| `dup_class.csv` | [15089542](https://www.data.go.kr/data/15089542/fileData.do) two medicines of one group | 2026-07-21 | 15,399 | KOGL type 1 |
| `elderly_caution.csv` | [15089521](https://www.data.go.kr/data/15089521/fileData.do) care from age 65 | 2026-07-21 | 1,597 | KOGL type 1 |
| `age_taboo.csv` | [15089531](https://www.data.go.kr/data/15089531/fileData.do) age limits | 2026-07-21 | 2,873 | KOGL type 1 |
| `pregnancy_taboo.csv` | [15089735](https://www.data.go.kr/data/15089735/fileData.do) pregnancy | 2026-07-21 | 18,804 | KOGL type 1 |
| `period_caution.csv` | [15089541](https://www.data.go.kr/data/15089541/fileData.do) longest course | 2026-07-21 | 378 | KOGL type 1 |
| `lactation_caution.csv` | [15131932](https://www.data.go.kr/data/15131932/fileData.do) breastfeeding | 2025-11-27 | 667 | KOGL type 2 |
| `hira_ingredient.csv` | [15067461](https://www.data.go.kr/data/15067461/fileData.do) ingredient codes | 2026-11-05 | 60,750 | KOGL type 1 |
| `hira_stdcode.csv` | [15067462](https://www.data.go.kr/data/15067462/fileData.do) registered products | 2026-11-30 | 312,086 | KOGL type 1 |

The first eight are published by the Korea Institute of Drug Safety and Risk Management, the last two by the Health Insurance
Review and Assessment Service. KOGL is the Korea Open Government License. Type 1 asks for attribution. **Type 2, the list for
breastfeeding, does not allow commercial use**, so whoever wants to sell something built on `data/dur.json` has to take that list out.

## Checks made by the build

Every step that could lose rows in silence is counted in `data/BUILD_REPORT.json`:

- The 512,464 forbidden product pairs come down to 23,619 pairs of ingredient codes. Expanded again they give exactly the
  512,464 official rows. The portal's own page says 542,996; the CSV and the JSON edition of the table both hold 512,464, with the
  same 23,619 pairs.
- 373 rows of the daily-limit table can be understood in more than one way. They are left out, so the app knows no daily limit for
  those codes.
- Products whose registration ended in 2018 or later stay in (7,326 of them, marked with the date): what lies in a drawer does not
  vanish on the day a registration ends.

## What was changed

Strength and pack sizes were split from names, and rows were merged into code tables. The warnings themselves are the official ones:
the app shows the Korean reason, the notice number and its date. The English versions in `data/notes.en.json` are machine drafts
made for this project; the page says so and shows the Korean text next to them.
