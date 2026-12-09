# Fixtures

A 14-row clone for `edges.test.ts`. The tests copy `items/` into a scratch graph's `items/` and `text/` into its `.cache/text/`, and serve `openalex/` as OpenAlex's answers. Nothing here is fetched while tests run.

- `items/`: 12 arXiv papers (ids 2603.22435, 2303.11366, 2009.12293, 2609.12541, 2610.22471, 2609.10522, 2611.16009, 2611.09892, 2611.14115, 2611.16872, 2610.02459, 2609.39507), and two rows from another field (DOIs 10.1038/s41586-021-03819-2 and 10.1101/2022.07.20.500902). Written by `lilac graph add`'s own writer, so they are real rows.
- `text/<row id>.txt`: the paper's reference list, one entry per line, taken from `https://arxiv.org/html/<id>`. An entry over 400 characters keeps its start and its tail, where the title and arXiv id are. Three lists are over 20 KB because trimming more would lose titles.
- `artefacts/<row id>.html`: one artefact in the version 2 format, with two highlights (one commented) and a pen stroke, for the Reflexion row. `artefacts.test.ts` copies it next to `items/`.
- `openalex/<work id>.json`: OpenAlex's answer for the two DOI rows, cut to the fields `getWork` reads. The second row cites the first, which is the one edge OpenAlex finds.

The text finder gives 32 edges among the 12 arXiv rows, the count the prototype measured on the full pages, and the frontier is those five rows without a citation plus the second DOI row.

To measure OpenAlex against the text finder on the same rows, with a key set and no cached lists:

```sh
export OPENALEX_API_KEY=...   # never print it
lilac graph init cmp
lilac graph add https://arxiv.org/abs/2603.22435 ...   # the 12 ids above
lilac graph link --all   # ends with: openalex only a, text only b, both c
```
