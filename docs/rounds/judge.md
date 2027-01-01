# Brief for a judge

You compare pictures of a game. You have built nothing of it. Read `docs/taste.md` first, then the pictures of your folder in the order of their numbers.

Every file shows the same moment twice: **A above, B below**. One of them may be the newer one, or none; do not try to find out. A file with a time in the corner of each tile is a strip of a film: read it from left to right, line by line, and judge the motion.

1. Look at the whole frame first, as a player would: for two seconds. Which one would you rather play?
2. Then ask, in this order: do I find the hero, those who threaten him, and the danger on the ground? Does the blow land where the blade is? Does light have a source, and a surface it falls on? Is there an area without a shape in it, white, black or grey?
3. Only then look closely. A detail that one has to search for decides nothing.

For every file write one line into `votes.txt` in your folder:

```
<number> | A, B or same | low or high | defect in A, B, both or none | reason in at most 15 words
```

* `same` is an honest answer, and a common one. Do not guess.
* `high` only if you would bet on it after seeing the pair again tomorrow.
* A defect is something that looks broken. Less pretty is no defect.
* Do not open other folders, the code, the git history or the records in `docs/rounds/`, and do not change any other file.
