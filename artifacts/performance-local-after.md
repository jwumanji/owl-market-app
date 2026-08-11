# Moon Market Public Performance Audit

Base URL: http://localhost:3017
Games: one-piece (one_piece), riftbound (riftbound), lorcana (lorcana)
Repeat: 3
Warmups: 1

## Pages

| Game | Route | Status | Median | Min | Max | HTML | img | card refs | next image | preloads | high priority | cache |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| global | home | 200 | 9ms | 8ms | 11ms | 209.6 KB | 8 | 20 | 10 | 2 | 0 | s-maxage=900, stale-while-revalidate=31535100 |
| one-piece | overview | 200 | 9ms | 9ms | 10ms | 247.6 KB | 2 | 0 | 5 | 1 | 0 | s-maxage=900, stale-while-revalidate=31535100 |
| one-piece | markets | 200 | 10ms | 9ms | 12ms | 321.7 KB | 42 | 200 | 90 | 1 | 0 | s-maxage=900, stale-while-revalidate=31535100 |
| one-piece | catalog | 200 | 41ms | 39ms | 43ms | 300.5 KB | 2 | 0 | 5 | 1 | 0 | private, no-cache, no-store, max-age=0, must-revalidate |
| one-piece | rarities | 200 | 10ms | 9ms | 10ms | 284.7 KB | 5 | 233 | 5 | 1 | 0 | s-maxage=3600, stale-while-revalidate=31532400 |
| one-piece | sets | 200 | 9ms | 9ms | 10ms | 335.8 KB | 45 | 0 | 136 | 2 | 2 | s-maxage=3600, stale-while-revalidate=31532400 |
| one-piece | characters | 200 | 9ms | 8ms | 9ms | 302.1 KB | 46 | 132 | 5 | 1 | 0 | s-maxage=3600, stale-while-revalidate=31532400 |
| one-piece | terminal/sealed | 200 | 12ms | 12ms | 15ms | 365.5 KB | 24 | 0 | 379 | 1 | 0 | s-maxage=3600, stale-while-revalidate=31532400 |
| riftbound | overview | 200 | 8ms | 8ms | 9ms | 206.7 KB | 2 | 0 | 5 | 1 | 0 | s-maxage=900, stale-while-revalidate=31535100 |
| riftbound | markets | 200 | 11ms | 10ms | 13ms | 322.1 KB | 32 | 0 | 515 | 1 | 0 | s-maxage=900, stale-while-revalidate=31535100 |
| riftbound | catalog | 200 | 38ms | 34ms | 39ms | 289.9 KB | 2 | 0 | 5 | 1 | 0 | private, no-cache, no-store, max-age=0, must-revalidate |
| riftbound | rarities | 200 | 10ms | 10ms | 13ms | 255.5 KB | 5 | 0 | 56 | 1 | 0 | s-maxage=300, stale-while-revalidate=31535700 |
| riftbound | sets | 200 | 9ms | 9ms | 9ms | 209.6 KB | 2 | 0 | 5 | 1 | 0 | s-maxage=3600, stale-while-revalidate=31532400 |
| riftbound | champions | 200 | 15ms | 14ms | 15ms | 539.4 KB | 46 | 0 | 753 | 1 | 0 | s-maxage=300, stale-while-revalidate=31535700 |
| riftbound | languages | 200 | 7ms | 6ms | 7ms | 186.0 KB | 2 | 0 | 5 | 1 | 0 | s-maxage=300, stale-while-revalidate=31535700 |
| riftbound | sales | 200 | 8ms | 8ms | 8ms | 184.4 KB | 2 | 0 | 5 | 1 | 0 | s-maxage=900, stale-while-revalidate=31535100 |
| lorcana | overview | 200 | 10ms | 9ms | 11ms | 211.4 KB | 2 | 0 | 5 | 1 | 0 | s-maxage=900, stale-while-revalidate=31535100 |
| lorcana | markets | 200 | 8ms | 8ms | 8ms | 248.3 KB | 2 | 0 | 5 | 1 | 0 | s-maxage=900, stale-while-revalidate=31535100 |
| lorcana | catalog | 200 | 29ms | 27ms | 31ms | 289.0 KB | 2 | 0 | 5 | 1 | 0 | private, no-cache, no-store, max-age=0, must-revalidate |
| lorcana | rarities | 200 | 9ms | 8ms | 12ms | 243.2 KB | 2 | 0 | 5 | 1 | 0 | s-maxage=3600, stale-while-revalidate=31532400 |
| lorcana | sets | 200 | 7ms | 7ms | 7ms | 221.5 KB | 2 | 0 | 5 | 1 | 0 | s-maxage=3600, stale-while-revalidate=31532400 |
| lorcana | characters | 200 | 9ms | 8ms | 10ms | 277.7 KB | 2 | 0 | 5 | 1 | 0 | s-maxage=3600, stale-while-revalidate=31532400 |
| lorcana | franchises | 200 | 7ms | 7ms | 7ms | 216.7 KB | 2 | 0 | 5 | 1 | 0 | s-maxage=3600, stale-while-revalidate=31532400 |
| lorcana | promos | 200 | 9ms | 8ms | 9ms | 289.4 KB | 2 | 0 | 5 | 1 | 0 | s-maxage=300, stale-while-revalidate=31535700 |

## APIs

| Game | Route | Status | Median | Min | Max | Body | Records/keys | cache |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| one-piece | markets | 200 | 3ms | 3ms | 5ms | 38.0 KB | 20 | public, max-age=60, s-maxage=300, stale-while-revalidate=900 |
| one-piece | markets value | 200 | 3ms | 3ms | 3ms | 38.0 KB | 20 | public, max-age=60, s-maxage=300, stale-while-revalidate=900 |
| one-piece | rarities | 200 | 4ms | 4ms | 10ms | 61.6 KB | 12 | public, max-age=60, s-maxage=300, stale-while-revalidate=900 |
| one-piece | sets | 200 | 3ms | 2ms | 3ms | 68.9 KB | 3 | public, max-age=60, s-maxage=300, stale-while-revalidate=900 |
| one-piece | characters overview | 200 | 3ms | 3ms | 3ms | 108.3 KB | 683 | public, max-age=60, s-maxage=300, stale-while-revalidate=900 |
| riftbound | markets | 200 | 3ms | 3ms | 4ms | 42.6 KB | 20 | public, max-age=60, s-maxage=300, stale-while-revalidate=900 |
| riftbound | markets value | 200 | 2ms | 2ms | 3ms | 42.6 KB | 20 | public, max-age=60, s-maxage=300, stale-while-revalidate=900 |
| riftbound | rarities | 200 | 2ms | 2ms | 2ms | 21.8 KB | 6 | public, max-age=60, s-maxage=300, stale-while-revalidate=900 |
| riftbound | sets | 200 | 2ms | 2ms | 2ms | 3.7 KB | 3 | public, max-age=60, s-maxage=300, stale-while-revalidate=900 |
| lorcana | markets | 200 | 4ms | 3ms | 5ms | 63.6 KB | 20 | public, max-age=60, s-maxage=300, stale-while-revalidate=900 |
| lorcana | markets value | 200 | 3ms | 3ms | 4ms | 63.6 KB | 20 | public, max-age=60, s-maxage=300, stale-while-revalidate=900 |
| lorcana | rarities | 200 | 2ms | 2ms | 2ms | 26.1 KB | 9 | public, max-age=60, s-maxage=300, stale-while-revalidate=900 |
| lorcana | sets | 200 | 2ms | 2ms | 2ms | 9.3 KB | 3 | public, max-age=60, s-maxage=300, stale-while-revalidate=900 |
| lorcana | characters overview | 200 | 4ms | 3ms | 4ms | 96.8 KB | 626 | public, max-age=60, s-maxage=300, stale-while-revalidate=900 |
