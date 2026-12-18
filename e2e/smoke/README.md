# End-to-end smoke test

A fake tenant's vocabulary and records (four English and French assets, three audience members) that pass contract 0.4, and a script that loads them into the live API and runs a few searches. Every name and URL here is invented.

```bash
DAY35_API_KEY=d35_... e2e/smoke/run.sh
```

Use a key for a throwaway tenant, never a real one. What to expect:

- **Works:** the YouTube and Spotify copies of episode 1 become one work, the short becomes a separate work whose parent is episode 1's, and the French episode stays on its own.
- **Search:** the English and French queries find their passages, and the `fr` filter returns only the French chunks. Vectorize takes a minute or two after ingest before new vectors show up.
- **Amplifiers:** for the French episode, only the French-speaking LP who opted in comes back.
