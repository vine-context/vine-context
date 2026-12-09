---
bump: minor
---
### Search reranks its results

`search` now reorders its first twenty results with a small cross-encoder (ms-marco-TinyBERT-L-2-v2, int8, about 5 MB), the one the browser app already used. It reads the question and each result together, so the claim that answers the question comes first more often. It runs on this machine, in the same addon as the sentence model, and nothing is sent anywhere.

It comes with the embedder packages (0.2.0). Where the package isn't installed, search keeps its own order, as before. `VINE_RERANK=off` turns it off, and `vine doctor` says whether it is in use. Each result gains a `rerank` score beside `score`.
