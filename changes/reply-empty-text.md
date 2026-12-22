### An empty reply is refused

`add_claim`, `ask_question` and `search` refuse text with no letter or digit, but `reply` accepted it, so a thread could get a reply that is only spaces or punctuation. `reply` now refuses it with the same message, `'text' needs at least one letter or digit.`
