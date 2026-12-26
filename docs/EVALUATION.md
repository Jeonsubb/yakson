# How well does it read?

The mistake that can hurt someone is a **wrong medicine accepted without a question**: the check would then run on a medicine that
is not in the bag. Everything else (a question, a line shown as unread, a photo sent back) costs time but no safety. So that one
number is reported first, and every test set that was ever made is reported, including the two that found mistakes.

## The photos

Real pill bags carry names and diagnoses, so there is no public collection to test on. `eval/` draws bags instead: six layouts
modelled on what Korean pharmacies print, with real registered products and invented patients, pharmacies and clinics. Each bag is
then turned into something like a phone photo (tilt, perspective, uneven light, shadow, blur, noise, JPEG) at four levels, from a flat
scan to a poor photo.

Development and test photos never share a product or a typeface. Each case has one to three bags of one patient, and most cases are
planted with something to find: a forbidden pair, a daily limit exceeded, the same ingredient twice.

## Three test sets, each scored once

| | Test 1 | Test 2 | Test 3 |
| --- | ---: | ---: | ---: |
| Seed | 20261226 | 20261227 | 20261228 |
| Version scored | [`da72b30`](https://github.com/Jeonsubb/yakson/commit/da72b30) | [`dd64010`](https://github.com/Jeonsubb/yakson/commit/dd64010) | [`c9add77`](https://github.com/Jeonsubb/yakson/commit/c9add77) |
| Bags / medicines | 395 / 1,618 | 400 / 1,651 | 401 / 1,572 |
| **Wrong medicine accepted** | **2** | **4** | **0** |
| 95% interval, share of medicines | 0.03 to 0.45% | 0.09 to 0.62% | 0 to 0.24% |
| Accepted correctly | 63.0% | 67.9% | 66.9% |
| Asked, right answer among the suggestions | 12.7% | 10.4% | 9.8% |
| Photos sent back as too blurred | 132 | 118 | 123 |
| Medicines missed on photos that were kept | 4 | 12 | 3 |

After test 1 and test 2 the causes of the wrong acceptances were fixed, each with a regression test, and a new set was drawn. After
test 3 nothing that decides was touched: **the code in this repository is the code that was scored**
(`git diff c9add77 -- src/core src/ocr models data` shows one file, `data/aliases.json`: the English shelf names for the typing box,
which plays no part in reading a photo).

By quality of the photo, test 3:

| | Bags | Sent back | Accepted correctly | Asked | Wrong |
| --- | ---: | ---: | ---: | ---: | ---: |
| Scan | 52 | 0 | 99.0% | 1.0% | 0 |
| Careful photo | 106 | 1 | 97.8% | 1.9% | 0 |
| Ordinary photo | 135 | 17 | 84.3% | 15.2% | 0 |
| Poor photo | 108 | 105 | 1.2% | 14.8% | 0 |

Poor photos are meant to be unreadable. The right answer to them is "take another one", and that is what they get.

### The six wrong acceptances

| Test | On the bag | Taken for | Cause | Now |
| --- | --- | --- | --- | --- |
| 1 | the ingredient line "시타글립틴100mg" | the product 시타글립정 100 mg | an ingredient differs from a product by one letter | a dictionary of ingredient names; such lines become a question |
| 1 | the ingredient line "발사르탄80mg" | the product 발사르정 80 mg | same | same |
| 2 | 파마가바펜틴캡슐 100 mg, strength not legible | 파마가바펜틴캡슐, a product registered without a strength | the name exists with and without strengths | every strength is checked, and the page says that the strength was not read |
| 2 | 로바토정 5 mg/10 mg, two ingredients | a one-ingredient brand of 5 mg, one letter away | the shorter name fits as far as it goes | a name that ends where the printed strength goes on costs evidence |
| 2 | 플라메드정 | 플라미드정, another medicine | the register writes the right one with an unclosed bracket, so it was never compared | names are cleaned of unclosed brackets |
| 2 | the ingredient line "에스암로디핀2.5mg" | the product 에스로디핀정 2.5 mg | second half of a combination, "칸데사르탄, 에스암로디핀" | lists of ingredients are split |

## Does scoring the pixels help?

The usual recipe is to take the recognised text and look up the most similar name. `eval/compare.mjs` swaps in that recipe and keeps
everything else: photos, networks, page rules, the check for blurred photos. Its similarity threshold is set on the development set,
at the point where it accepts as many medicines correctly as Yakson.

| Test 3, 1,572 medicines | Accepted correctly | Accepted wrongly |
| --- | ---: | ---: |
| Nearest name, exact matches only | 878 | 0 |
| Nearest name, threshold from the development set | 1,040 | 6 |
| **Yakson: names scored against the pixels** | **1,052** | **0** |

One of the six: the bag says 뉴넥스정, a senna laxative, once in the guide and once in the receipt. In the receipt the network's favourite
reading was "뉴백스정", which does not exist, and the nearest registered name is 뉴빅스정: clopidogrel, a blood thinner. The probabilities
behind the same reading put 뉴넥스정 first (-0.3 nats against -8.0). Letters and pixels disagree, so Yakson would ask about this line; the one
in the guide was clear and settled it. (One other of the six is the right medicine in a different strength.)

## Real photos

33 photos of real bags were found by image search. The printed medicines were written down first, then the reader ran. These photos
were never used to change anything. They are not in this repository, because they belong to others and some show names.

| | |
| --- | --- |
| Photos | 33, of which 9 sent back as too blurred or too small |
| Medicines on the 24 others | 89 |
| Accepted correctly | 75 (84%) |
| Asked, right answer among the suggestions | 9 |
| Shown as an unread line | 2 |
| Missed without a word | 3 |
| **Wrong medicine accepted** | **0** |
| Amounts, where printed (45 medicines) | per dose 33 right, 11 left open, 1 wrong; times a day 32, 12, 1; days 32, 13, 0 |

This is a small set. With 0 wrong among 75 accepted, the true rate could still be as high as 5%.

## Amounts, dates, phone numbers (test 3)

| | Correct | Left open | Wrong |
| --- | ---: | ---: | ---: |
| Amount per dose | 838 | 79 | 1 |
| Times a day | 1,002 | 45 | 5 |
| Days | 990 | 61 | 1 |
| Date dispensed | 287 | 111 | 3 |
| Pharmacy name | 331 | 41 | 29 |
| Pharmacy phone | 191 | 209 | 1 |

The two networks read every number twice, from two crops. Where the readings differ, the field stays empty. The known mistakes:
"1일 3회" printed so softly that only two of the three times of day were legible (2 instead of 3), and a "90" whose zero was lost in a
shadow. The page therefore says that the pharmacist's word goes before the day plan. Pharmacy names are only used as a label.

## Warnings (test 3)

The rules look up tables, so a warning is as right as the reading. In the cases where every photo was good enough to keep, 228 of 231
expected warnings appeared after the questions were answered, and none that was not expected. Counting the blurred photos as well, and
without answering any question, it is 301 of 541 with one false one: a reason to take the photo again when the page asks for it.

## What this does not show

- The bags are drawn by a program. Crumpled plastic, glare, handwriting and layouts nobody has drawn yet are not in it.
- The generator and the reader were written by the same people in the same week.
- Nobody has used this with their own medicines yet, and no pharmacist has reviewed it.

## Repeat it

```sh
npm install
# typefaces (Open Font License) from Google Fonts into eval/fonts: NanumMyeongjo, GowunDodum, IBMPlexSansKR, NanumGothicCoding, GothicA1, GowunBatang
node eval/make-set.mjs --split test --cases 200 --seed 20261228 --layouts all --fonts eval/fonts --out eval/out/test3
node eval/run-eval.mjs --set eval/out/test3 --models models --report test3.json
```
