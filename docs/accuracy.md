# How accurate it is

`worker/evals/` holds six short cuts drawn for this purpose, so the right answer to every one is known. They cover what tends to go wrong: a clean cut that must stay quiet, a label that is half a second short, `#adventure` posing as `#ad`, a competitor's name, and claims in Hindi and Hinglish.

With a Token Factory key, from `worker/`:

```bash
NEBIUS_API_KEY=your-key .venv/bin/python evals/run.py --write
```

It runs full reviews on the real model, then writes below what was found, what was missed, what was wrongly raised, how far off the label timing was, and the tokens and cost. Add `--repeat 3` to see whether the answers are stable.

Drawn cuts are easier to read than phone footage. A good result here is needed before trying real cuts, and does not replace it.

## Results

Not run on the real model yet.
