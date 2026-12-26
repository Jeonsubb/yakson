# What comes from others

The files in `data/`, `models/`, `vendor/` and `fonts/` come from others and keep their own terms. The code is under the MIT licence in
[LICENSE](LICENSE). More about the data is in [docs/DATA.md](docs/DATA.md).

| Part | Where | From | Terms |
| --- | --- | --- | --- |
| Text detector, PP-OCRv5 mobile (ONNX) | `models/det.onnx` | PaddleOCR, Baidu | Apache 2.0 |
| Korean text recogniser, PP-OCRv5 mobile (ONNX) and its character list | `models/rec_korean.onnx`, `models/rec_korean_dict.txt` | PaddleOCR, Baidu | Apache 2.0 |
| ONNX Runtime Web 1.31.1 | `vendor/` | Microsoft | MIT |
| IBM Plex Sans, Latin subset | `fonts/` | IBM | SIL Open Font License 1.1 (`fonts/OFL.txt`) |
| Drug-safety tables and product register | `data/` | Ministry of Food and Drug Safety, Korea Institute of Drug Safety and Risk Management, Health Insurance Review and Assessment Service | Korea Open Government License, see `docs/DATA.md` |

Used only for development, not shipped: onnxruntime-node, @napi-rs/canvas, jpeg-js, pngjs, and nine Korean typefaces under
the Open Font License for drawing the evaluation bags.

The networks are used as published; nothing was retrained. Everything in `src/`, `eval/`, `scripts/` and `test/` was written for this
project during the hackathon.
