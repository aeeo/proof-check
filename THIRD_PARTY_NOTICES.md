# Third-party notices

`src/generated.js` is a derived data table built by `scripts/build-lexicon.mjs` from
the following open-source dictionaries. The generator keeps only transformed word
pairs; the original dictionaries are not redistributed in this repository.

`src/block-generated.js` is built by `scripts/build-blocklist.mjs` from jieba and
pinyin-data, and uses the 码谱 Chinese dictionary (`mapull/chinese-dictionary`) as
the known-word filter. `src/block-curated.js` and `src/hint-curated.js` are
hand-curated lists; a few entries were cross-checked against pycorrector and
honlnk's dsh-input-assist data.

`src/english-data.js` is built by `scripts/build-english-data.mjs` from the
English spelling data in `data/english-words.txt`, `data/english-typos.tsv`
(derived from adithyanraj03/dsh-spell-check) and `data/english-allowlist.txt`
(derived from hermitdave/FrequencyWords).

## jieba

- Project: https://github.com/fxsjy/jieba
- Used for: Chinese word frequency dictionary (`jieba/dict.txt`)
- License: MIT

```text
The MIT License (MIT)

Copyright (c) 2013 Sun Junyi

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

The MIT terms above also apply to the following sources, with their respective
copyright notices:

```text
The MIT License (MIT)

Copyright (c) 2021 码谱 (mapull/chinese-dictionary)
Copyright (c) 2018 PWXCOO (xinhua)
Copyright (c) honlnk (dsh-input-assist, licensed MIT in its package.json)
Copyright (c) 2026 Adithya N Raj (dsh-spell-check)
Copyright (c) 2016 Hermit Dave (FrequencyWords)
```

## mapull/chinese-dictionary

- Project: https://github.com/mapull/chinese-dictionary
- Used for: known-word filter and idiom data during generation/validation
- License: MIT (Copyright 2021 码谱)
- Note: the project README states that some upstream data provenance is
  uncertain and advises caution for commercial use; the generated tables can be
  rebuilt with a different word list via `scripts/build-blocklist.mjs`.

## xinhua

- Project: https://github.com/pwxcoo/chinese-xinhua
- Used for: development-time validation of candidate words (not redistributed)
- License: MIT (Copyright 2018 PWXCOO)

## pycorrector

- Project: https://github.com/shibing624/pycorrector
- Used for: reference and cross-checking of curated typo entries
- License: Apache License 2.0 — full text in [`LICENSES/Apache-2.0.txt`](./LICENSES/Apache-2.0.txt)

## dsh-input-assist

- Project: https://github.com/honlnk/dsh-input-assist
- Used for: reference and cross-checking of some two-character hint entries
- License: MIT (declared in its package.json; no LICENSE file in the repository
  at the time this file was written)

## dsh-spell-check

- Project: https://github.com/adithyanraj03/dsh-spell-check
- Used for: base English word list and curated misspelling table
- License: MIT (Copyright 2026 Adithya N Raj)

## FrequencyWords

- Project: https://github.com/hermitdave/FrequencyWords
- Used for: additional allowed English words (`en_50k` frequency list)
- License: MIT (Copyright 2016 Hermit Dave)

## pinyin-data

- Project: https://github.com/mozillazg/pinyin-data
- Used for: pronunciation data (`pinyin.txt`)
- License: MIT

```text
The MIT License (MIT)

Copyright (c) 2016 mozillazg

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
