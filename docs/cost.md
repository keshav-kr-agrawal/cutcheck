# What a review costs

**No review has been run against the real model yet, so there is no measured cost here.** This page gives what is known and how to get the number.

Known, from the 47 second demo cut:

| | |
| --- | --- |
| Frames sampled | 64 |
| Model calls | 23 to 24 |
| Images sent | about 165, because more than one pass looks at the same frame |

Not known: how many tokens an image costs on Nemotron 3.5 Super VL. Nebius does not publish it.

At $0.30 per million input tokens, 165 images come to:

| If an image is | Images cost |
| --- | --- |
| 1,000 tokens | $0.05 |
| 2,000 tokens | $0.10 |

Text and output add a cent or so. That is above the $0.015 to $0.03 estimated in section 7.3 of the README, which counted each frame once.

## Get the real number

Every review stores the token counts Token Factory reports. With a key set, review a cut, then:

```bash
docker compose exec db psql -U cutcheck -c "select usage, cost_usd from review_run where status = 'done' order by finished_at desc limit 1"
```

Put the result here with the date.
