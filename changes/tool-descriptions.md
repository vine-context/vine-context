### Tool descriptions reach agents whole

Six descriptions of tool arguments in `models/temporal-claims/tools.yaml` (and one in `model.yaml`) had commas and were written unquoted inside `{ }`, so YAML ended each one at its first comma. Agents saw `add_claim`'s `source` as "Where it came from (URL" and `search`'s `kind` as "Only claims". They are quoted now, and a test checks them.
