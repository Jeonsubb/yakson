<div align="center">

<img src="icons/icon-192.png" width="64" height="64" alt="Yakson icon">

# Yakson 약손

**Photograph every pill bag in the house. Yakson reads them on your own device and checks the medicines against each other with
Korea's official drug-safety tables.**

[Open the app](https://jeonsubb.github.io/yakson/) · [Watch the video, 2:46](https://youtu.be/fv9o7XhrLo0) · [Devpost](https://devpost.com/software/yakson) · [How well does it read?](docs/EVALUATION.md) · [Data and licences](docs/DATA.md)

![ForgeHacks December 2026](https://img.shields.io/badge/ForgeHacks-December%202026-0a6847?style=flat-square)
![Runs in the browser, works offline](https://img.shields.io/badge/runs%20in%20the%20browser-works%20offline-4f5d56?style=flat-square)
![ONNX Runtime Web](https://img.shields.io/badge/ONNX%20Runtime%20Web-WebAssembly-4f5d56?style=flat-square)
![MIT licence](https://img.shields.io/badge/licence-MIT-4f5d56?style=flat-square)

</div>

![Three pill bags from three pharmacies, and the warning that simvastatin from one and itraconazole from another must not be taken together](docs/screen.jpg)

*Yakson* means "healing hand". It is what Korean parents say while they rub a child's sore belly: "Mom's hand is a healing hand."

> [!NOTE]
> A reading and look-up aid made by students, not a medical device. No pharmacist has reviewed it yet. See [Limits](#limits).

## Try it

Press **Try it with three sample bags** in the app and answer its one question: the smudge on bag 3 hides 울트라셋정. Then add the medicine
no prescription system knows about: type `tylenol`, pick the 500 mg tablet, 2 per dose, 4 times a day. 울트라셋 already contains the same
acetaminophen, so the day adds up to 4,975 mg. The limit is 4,000.

<table>
  <tr>
    <td align="center" valign="top" width="25%"><img src="docs/readme/home.jpg" width="200" alt="The first page: who takes these medicines, then buttons to photograph a bag, choose photos or try three sample bags"></td>
    <td align="center" valign="top" width="25%"><img src="docs/readme/question.jpg" width="200" alt="Bag 3 with a smudged name, and the question: which medicine is this? with 울트라셋정 and three other close names"></td>
    <td align="center" valign="top" width="25%"><img src="docs/readme/check.jpg" width="200" alt="The warning: do not take simvastatin from bag 1 and itraconazole from bag 2 together, with the official reason and notice number"></td>
    <td align="center" valign="top" width="25%"><img src="docs/readme/limit.jpg" width="200" alt="The warning: too much acetaminophen in one day, 4,975 mg against an official limit of 4,000 mg, with a button to call the pharmacy"></td>
  </tr>
  <tr>
    <td align="center" valign="top"><sub>Who takes these, then the bags</sub></td>
    <td align="center" valign="top"><sub>A smudged name: it asks instead of guessing</sub></td>
    <td align="center" valign="top"><sub>A forbidden pair across two pharmacies</sub></td>
    <td align="center" valign="top"><sub>Ultracet plus shop Tylenol: 4,975 mg a day</sub></td>
  </tr>
</table>

<sub>Captured from the live app on a 390 px wide phone view, with the sample bags. The patients, pharmacies and clinics on them are invented.</sub>

## Why

In Korea medicine comes in printed paper bags, and households collect them: blood pressure from one clinic, an antifungal from another,
painkillers from a third.

- **The national check looks at the moment of prescribing and dispensing.** It is called DUR and it is good. It cannot see last
  month's leftovers or the Tylenol from the convenience store.
- **For most medicines doctors may skip it.** Since 24 December 2026, during this hackathon, they have to run it before they prescribe
  narcotics or psychotropics. For everything else the law asks for a check but not for this system [1, 2].
- **2.75 million people aged 65 and over were on five or more medicines for 90 days or longer in 2019**, up from 1.65 million in
  2010 [3].
- **2.99 million foreign nationals were in Korea in October 2026** [4]. The bag in their hand is printed in Korean.

## What it does

1. **Reads the bags.** Names, amounts, dates, the pharmacy and its phone number, from photos of six kinds of layout.
2. **Asks when it is not sure.** It shows the strip of the photo next to the closest registered names. A photo that is too blurred is
   sent back instead of being guessed at.
3. **Checks everything against everything**: forbidden pairs, the same ingredient under two brand names, daily limits added up over
   all bags, two medicines of one kind, age, pregnancy, breastfeeding, length of the course. It also notices bags whose course ended
   long ago, bags of two different people and products that are no longer registered.
4. **Says what to do**: ask before the next dose, with a button that calls the pharmacy printed on the bag, the official reason and the
   number of the notice it comes from.
5. **Puts the day on one page**, and a second page in Korean for the pharmacist. It speaks English and Korean, on screen and aloud.

## How it works

![From the photo to the warning: detector, recogniser, name scoring, decision, rule engine](docs/how.jpg)

**The networks read, they do not decide.** Two small open networks (PP-OCRv5, 18 MB together) find the printed lines and give, for every
narrow slice of a line, a probability for each of 12,000 characters.

**Names are scored against the pixels.** Reading off the likeliest character per slice often gives a name that does not exist. So Yakson
turns the question around: which of the 53,888 registered products does the photo support? It takes the names that share letters with
the line, aligns each of them with those probabilities ([`lattice.js`](src/core/lattice.js)) and compares the best one with the best one
*of another ingredient* ([`matcher.js`](src/core/matcher.js)).

A case from the test set. The bag says 뉴넥스정, a senna laxative. The network read "뉴백스정", which does not exist. The most similar
registered name is 뉴빅스정: clopidogrel, a blood thinner. Against the pixels 뉴넥스정 comes first, and 뉴빅스정 is at least 2,000 times less
likely. Because the letters and the pixels disagree, Yakson would still ask about this line.

**A small calibrated model decides when to ask.** A logistic regression over seven signals, trained on 2,928 matches from a separate
development set, gives the probability that a name is right. Below its threshold, or when a medicine with another ingredient comes
close, the line becomes a question. Numbers are read twice, and stay empty when the two readings disagree.

**Rules give the warnings, not a language model.** The rule engine ([`dur.js`](src/core/dur.js)) looks up the official tables: 512,464
forbidden product pairs, daily limits for 1,016 ingredient codes, and the rules for age, pregnancy, breastfeeding, duplicates and length of
the course. Every warning can be traced to a row.

**Nothing leaves the device.** There is no server and no API key. The networks run in the browser on WebAssembly. A security policy
forbids the page to contact any other server, so this is enforced and not only promised, and after the first visit it works in
flight mode. A photo takes about two seconds on a recent MacBook, and longer while
the computer is busy with something else.

## How well it works

The mistake that matters is a wrong medicine accepted without a question. Three sets of about 400 generated bag photos were each scored
once:

| | Medicines | Accepted correctly | Asked | **Accepted wrongly** |
| --- | ---: | ---: | ---: | ---: |
| Test 1 | 1,618 | 63% | 13% | **2** |
| Test 2, after fixing the causes | 1,651 | 68% | 10% | **4** |
| Test 3, after fixing those | 1,572 | 67% | 10% | **0** (95% upper bound 0.24%) |
| Test 3, looking up the nearest name instead | 1,572 | 66% | | **6** |

About a quarter of these photos are meant to be unreadable, and nearly everything that is missing from 100% was on photos that Yakson sent
back. On careful photos it accepts 98% correctly.

On 33 real photos found online, with the answers written down first, it accepted no wrong medicine either: 24 photos were good enough,
and 75 of their 89 medicines were accepted correctly. The code in this repository is the code that was scored in test 3.
[All numbers, all mistakes and what the test does not show](docs/EVALUATION.md)

## Limits

- It is a reading and look-up aid made by students, not a medical device. No pharmacist has reviewed it yet.
- It knows the official tables and nothing else. They list forbidden pairs only: warfarin with aspirin, which needs care but is not
  forbidden, raises no warning, and the app says that no warning is not an all-clear. No allergies, food, kidney function or medical
  history either.
- Most of the testing was done on generated photos. Handwritten bags and text on plastic pouches are not supported.
- The English reasons are machine drafts. The official Korean text is always shown next to them.
- It was tried in one Chromium-based browser on a Mac. What an iPhone refuses, 4 GB of shared memory and sometimes helper threads, was only
  imitated: the app then asks for less memory, or runs on one core. It has not been tried on a real iPhone yet.

## Built with

| Part | What |
| --- | --- |
| Reading | PaddleOCR PP-OCRv5 mobile detector and Korean recogniser, as ONNX, used unchanged ([`models/`](models)) |
| Running them | ONNX Runtime Web 1.31.1 on WebAssembly, inside a module worker ([`src/worker.js`](src/worker.js)) |
| Matching names | alignment against the registered products and a calibrated logistic regression ([`src/core/`](src/core)) |
| Warnings | official DUR tables from data.go.kr, turned into compact files by [`scripts/build-data.mjs`](scripts/build-data.mjs) |
| Page | plain JavaScript modules, no framework and no build step; a service worker for offline use and the security policy ([`sw.js`](sw.js)) |
| Tests | Node's built-in test runner (`node --test`) |

## Run it

```sh
npm run serve          # http://localhost:8080, no build step and no dependencies
npm install && npm test  # 76 tests
```

<details>
<summary>What is where</summary>

| | |
| --- | --- |
| `src/core/` | names, amounts, page layout, matching and the rule engine; plain JavaScript that also runs in Node |
| `src/ocr/` | what happens before and after the two networks |
| `src/ui/`, `src/worker.js`, `src/memory.js`, `src/find.js`, `sw.js` | the page, the worker that does the heavy part, starting up where memory is short, the typing box, offline use and the security policy |
| `eval/` | bag generator, evaluation, training of the calibrated model, all results |
| `scripts/build-data.mjs` | official files to compact tables, with checks |

How to repeat the evaluation is at the end of [docs/EVALUATION.md](docs/EVALUATION.md#repeat-it).

</details>

## How this was made

Yakson was made for ForgeHacks December 2026. The first line was written on 26 December 2026; nothing existed before.

The networks are PaddleOCR's, unchanged. The voice in the demo video is synthetic (Kokoro-82M). The patients, pharmacies and clinics on
the sample bags are invented; the medicines on them are real products.

## References and credits

1. Ministry of Health and Welfare, press release of 23 December 2026 on the mandatory DUR check for narcotics:
   [korea.kr](https://www.korea.kr/common/download.do?fileId=198617229&tblKey=GMN). Medical Service Act, article 18-2 (2).
2. Health Insurance Review and Assessment Service, questions and answers on the DUR check, 5 November 2026:
   [koa.or.kr](https://koa.or.kr/bbs/download.php?code=insurance&number=36320), question 2.
3. Statistics Korea, *Korean Social Trends 2024*, on people aged 65 and over with five or more medicines:
   [mods.go.kr](https://mods.go.kr/boardDownload.es?bid=12305&list_no=434581&seq=2).
4. Korea Immigration Service, monthly statistics, October 2026: 2,988,070 foreign nationals on 31 October, 2,299,196 of them long-term:
   [immigration.go.kr](https://www.immigration.go.kr/bbs/immigration/227/502359/download.do).

Drug data: Ministry of Food and Drug Safety, Korea Institute of Drug Safety and Risk Management, Health Insurance Review and Assessment
Service, through [data.go.kr](https://www.data.go.kr) ([details](docs/DATA.md)). Networks: [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR)
(Apache 2.0). Runtime: [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (MIT). Type: IBM Plex Sans (OFL). Voice in the
video: [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) (Apache 2.0). AI tool used while building: Claude (Anthropic). Full list in
[THIRD_PARTY.md](THIRD_PARTY.md). The code is under the [MIT licence](LICENSE); the files in `data/`, `models/`, `vendor/` and `fonts/`
come from others and keep their own terms.

## 한국어 요약

집에 있는 약봉투를 모두 찍으면, 기기 안에서 약 이름과 용법을 읽고 공식 DUR 표로 함께 먹어도 되는지 확인합니다. 병원과 약국의 DUR 점검은 처방·조제
순간의 약만 볼 수 있어서, 먹다 남은 약이나 편의점에서 산 진통제는 놓칩니다. 약손은 그 빈틈을 봅니다.

- 사진은 기기를 벗어나지 않습니다. 서버도 API 키도 없고, 한 번 열어 두면 비행기 모드에서도 됩니다.
- 확신이 없으면 짐작하지 않고 되묻습니다. 개발에 쓰지 않은 합성 사진 401장(약 1,572개) 시험에서 틀린 약을 받아들인 적은 없었습니다.
- 경고는 공식 표에서 그대로 찾아 고시번호와 함께 보여 줍니다. 언어 모델이 지어낸 문장이 아닙니다.
- 의료기기가 아니며, 아직 약사의 검토를 받지 않았습니다. 판단은 의사·약사에게 맡기세요.
