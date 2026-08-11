# Moon Market Public Performance Audit

Base URL: https://owl-market-app.vercel.app
Games: one-piece (one_piece), riftbound (riftbound), lorcana (lorcana)
Repeat: 3
Warmups: 1

## Pages

| Game | Route | Status | Median | Min | Max | HTML | img | card refs | next image | preloads | high priority | cache |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| global | home | 200 | 59ms | 59ms | 85ms | 210.8 KB | 8 | 20 | 0 | 2 | 0 | public, max-age=0, must-revalidate |
| one-piece | overview | 200 | 63ms | 62ms | 76ms | 248.9 KB | 2 | 0 | 0 | 1 | 0 | public, max-age=0, must-revalidate |
| one-piece | markets | 200 | 63ms | 61ms | 71ms | 323.7 KB | 42 | 204 | 85 | 5 | 8 | public, max-age=0, must-revalidate |
| one-piece | catalog | 200 | 712ms | 709ms | 717ms | 301.4 KB | 2 | 0 | 0 | 0 | 0 | private, no-cache, no-store, max-age=0, must-revalidate |
| one-piece | rarities | 200 | 68ms | 66ms | 69ms | 285.4 KB | 5 | 233 | 0 | 1 | 0 | public, max-age=0, must-revalidate |
| one-piece | sets | 200 | 69ms | 68ms | 86ms | 561.3 KB | 104 | 0 | 1782 | 4 | 6 | public, max-age=0, must-revalidate |
| one-piece | characters | 200 | 61ms | 60ms | 69ms | 303.6 KB | 46 | 132 | 0 | 1 | 0 | public, max-age=0, must-revalidate |
| one-piece | terminal/sealed | 200 | 63ms | 62ms | 71ms | 367.1 KB | 24 | 0 | 374 | 1 | 0 | public, max-age=0, must-revalidate |
| riftbound | overview | 200 | 63ms | 61ms | 64ms | 208.0 KB | 2 | 0 | 0 | 1 | 0 | public, max-age=0, must-revalidate |
| riftbound | markets | 200 | 62ms | 62ms | 63ms | 331.3 KB | 32 | 0 | 574 | 5 | 8 | public, max-age=0, must-revalidate |
| riftbound | catalog | 200 | 692ms | 501ms | 726ms | 290.8 KB | 2 | 0 | 0 | 0 | 0 | private, no-cache, no-store, max-age=0, must-revalidate |
| riftbound | rarities | 200 | 61ms | 61ms | 63ms | 257.2 KB | 5 | 0 | 51 | 1 | 0 | public, max-age=0, must-revalidate |
| riftbound | sets | 200 | 65ms | 64ms | 70ms | 210.0 KB | 2 | 0 | 0 | 1 | 0 | public, max-age=0, must-revalidate |
| riftbound | champions | 200 | 830ms | 700ms | 1093ms | 602.9 KB | 46 | 0 | 748 | 0 | 0 | private, no-cache, no-store, max-age=0, must-revalidate |
| riftbound | languages | 200 | 62ms | 59ms | 66ms | 187.3 KB | 2 | 0 | 0 | 1 | 0 | public, max-age=0, must-revalidate |
| riftbound | sales | 200 | 61ms | 61ms | 61ms | 185.6 KB | 2 | 0 | 0 | 1 | 0 | public, max-age=0, must-revalidate |
| lorcana | overview | 200 | 60ms | 60ms | 62ms | 212.7 KB | 2 | 0 | 0 | 1 | 0 | public, max-age=0, must-revalidate |
| lorcana | markets | 200 | 62ms | 61ms | 63ms | 249.8 KB | 2 | 0 | 0 | 1 | 0 | public, max-age=0, must-revalidate |
| lorcana | catalog | 200 | 722ms | 690ms | 1324ms | 289.9 KB | 2 | 0 | 0 | 0 | 0 | private, no-cache, no-store, max-age=0, must-revalidate |
| lorcana | rarities | 200 | 64ms | 62ms | 71ms | 244.7 KB | 2 | 0 | 0 | 1 | 0 | public, max-age=0, must-revalidate |
| lorcana | sets | 200 | 62ms | 60ms | 65ms | 221.8 KB | 2 | 0 | 0 | 1 | 0 | public, max-age=0, must-revalidate |
| lorcana | characters | 200 | 61ms | 59ms | 69ms | 279.1 KB | 2 | 0 | 0 | 1 | 0 | public, max-age=0, must-revalidate |
| lorcana | franchises | 200 | 718ms | 684ms | 773ms | 218.5 KB | 2 | 0 | 0 | 0 | 0 | private, no-cache, no-store, max-age=0, must-revalidate |
| lorcana | promos | 200 | 714ms | 702ms | 1100ms | 291.1 KB | 2 | 0 | 0 | 0 | 0 | private, no-cache, no-store, max-age=0, must-revalidate |

## APIs

| Game | Route | Status | Median | Min | Max | Body | Records/keys | cache |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| one-piece | markets | 200 | 61ms | 56ms | 62ms | 38.0 KB | 20 | public, max-age=60 |
| one-piece | markets value | 200 | 64ms | 59ms | 67ms | 38.0 KB | 20 | public, max-age=60 |
| one-piece | rarities | 200 | 57ms | 57ms | 64ms | 61.3 KB | 12 | public, max-age=60 |
| one-piece | sets | 200 | 57ms | 56ms | 57ms | 66.7 KB | 3 | public, max-age=60 |
| one-piece | characters overview | 200 | 63ms | 56ms | 64ms | 108.3 KB | 683 | public, max-age=60 |
| riftbound | markets | 200 | 61ms | 60ms | 63ms | 42.6 KB | 20 | public, max-age=60 |
| riftbound | markets value | 200 | 55ms | 55ms | 58ms | 42.6 KB | 20 | public, max-age=60 |
| riftbound | rarities | 200 | 55ms | 55ms | 56ms | 21.8 KB | 6 | public, max-age=60 |
| riftbound | sets | 200 | 55ms | 55ms | 58ms | 3.7 KB | 3 | public, max-age=60 |
| lorcana | markets | 200 | 60ms | 56ms | 61ms | 63.6 KB | 20 | public, max-age=60 |
| lorcana | markets value | 200 | 58ms | 56ms | 62ms | 63.6 KB | 20 | public, max-age=60 |
| lorcana | rarities | 200 | 58ms | 54ms | 66ms | 26.2 KB | 9 | public, max-age=60 |
| lorcana | sets | 200 | 62ms | 55ms | 64ms | 9.3 KB | 3 | public, max-age=60 |
| lorcana | characters overview | 200 | 66ms | 65ms | 70ms | 96.8 KB | 626 | public, max-age=60 |
