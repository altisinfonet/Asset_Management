# Load test results (M6-MON-04, 2026-12-16/17)

The summary tables of the runs behind [docs/engineering/capacity.md](../../docs/engineering/capacity.md), produced by
`node loadtest/summarize.mjs` from the raw results (not committed). The server: 4 vCPU / 8 GB imitated with
`loadtest/compose.loadtest.yml`; the data: 402 organisations, 1,809,420 assets, 4.5 GB.

| Run                                                                                 | What it is                                                                                                                        |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `mix-50rps`, `mix-60rps`, `mix-80rps`                                               | The mix for 5 minutes on the final image (`DB_POOL_MAX=20`, PgBouncer pool 24, `503` on an overloaded pool)                       |
| `mix-100rps`                                                                        | 5 minutes at 100 req/s with pools 20/24 on the image before the `503` fix (its errors are `500`s)                                 |
| `pool10-mix-50rps`, `pool10-mix-80rps` (3 minutes), `pool10-mix-100rps` (5 minutes) | Before the pool fix: `DB_POOL_MAX=10`, PgBouncer pool 16 (the api's pool was sampled only in the 80 req/s run)                    |
| `two-api-mix-80rps`                                                                 | Two api processes on the same 4 CPUs, 12 connections each                                                                         |
| `heavy-mix-50rps`                                                                   | The first mix: 3% reports and 0.5% CSV exports (30 a minute at 100 req/s), 3 minutes                                              |
| `logins-10ps`, `logins-30ps`, `logins-60ps`                                         | Correct sign-ins a second next to 20 reads a second of 50 organisations, 1 minute each (`logins-10ps` ran first, on a cold cache) |
| `attack-1ip-20ps`, `attack-5000ip-40ps`                                             | Wrong passwords from one address and from 5,000 addresses, next to the same reads and one sign-in a second                        |

The CPU column counts 100% per core (the server has 400%); the samples come every 8-10 seconds.

### logins-10ps

Total: 1834 requests, 28.5 req/s achieved, p95 720.3 ms, errors 0%, dropped iterations 17; sign-ins {"200":584,"429":0,"other":0}

| Request | n   | p50 ms | p95 ms | p99 ms | max ms | errors % |
| ------- | --- | ------ | ------ | ------ | ------ | -------- |
| login   | 584 | 156.5  | 2216.1 | 3367.1 | 3568.2 | 0        |
| scan    | 713 | 36.1   | 215.8  | 385.9  | 556.1  | 0        |
| list    | 487 | 27.8   | 186.3  | 303.1  | 440.7  | 0        |

CPU (100% = one core; the server has 4): postgres 48% (max 56%), api 67% (max 136%), worker 42% (max 68%), pgbouncer 14% (max 16%), scheduler 5% (max 13%), clamav 0% (max 0%); sum of averages 176% of 400%.
Peak memory: postgres 2790 MiB, api 372 MiB, worker 291 MiB, pgbouncer 11 MiB, scheduler 207 MiB, clamav 1053 MiB.
PgBouncer: at most 0 clients waiting for a server connection (longest wait 0 s); Postgres: at most 2 active of 50 connections. api: at most 1 of its tenant pool in use and 0 requests waiting for one; event loop delay p99 up to 22 ms. 3 samples.

### attack-1ip-20ps

Total: 2513 requests, 40 req/s achieved, p95 44.7 ms, errors 0%, dropped iterations 0; sign-ins {"200":61,"429":0,"other":0}; wrong passwords {"200":0,"401":30,"429":1171,"other":0} from 1 address(es)

| Request | n    | p50 ms | p95 ms | p99 ms | max ms | errors % |
| ------- | ---- | ------ | ------ | ------ | ------ | -------- |
| login   | 61   | 58.7   | 116.4  | 148.3  | 161.8  | 0        |
| scan    | 716  | 12.1   | 24.1   | 32     | 54.7   | 0        |
| list    | 485  | 11.7   | 21.5   | 29.4   | 41.8   | 0        |
| attack  | 1201 | 5.5    | 12.7   | 60.7   | 99.2   | 0        |

CPU (100% = one core; the server has 4): postgres 18% (max 58%), api 23% (max 66%), worker 21% (max 42%), pgbouncer 7% (max 12%), scheduler 1% (max 13%), clamav 0% (max 0%); sum of averages 70% of 400%.
Peak memory: postgres 2664 MiB, api 405 MiB, worker 291 MiB, pgbouncer 12 MiB, scheduler 209 MiB, clamav 1053 MiB.
PgBouncer: at most 0 clients waiting for a server connection (longest wait 0 s); Postgres: at most 2 active of 46 connections. api: at most 1 of its tenant pool in use and 0 requests waiting for one; event loop delay p99 up to 12 ms. 7 samples.

### logins-30ps

Total: 3052 requests, 48.7 req/s achieved, p95 112.1 ms, errors 0%, dropped iterations 0; sign-ins {"200":1801,"429":0,"other":0}

| Request | n    | p50 ms | p95 ms | p99 ms | max ms | errors % |
| ------- | ---- | ------ | ------ | ------ | ------ | -------- |
| login   | 1801 | 53.9   | 129.4  | 183.9  | 383.1  | 0        |
| scan    | 702  | 13.7   | 44.3   | 95     | 234.4  | 0        |
| list    | 499  | 13.6   | 40.8   | 66.7   | 165.7  | 0        |

CPU (100% = one core; the server has 4): postgres 28% (max 62%), api 103% (max 119%), worker 20% (max 46%), pgbouncer 8% (max 16%), scheduler 2% (max 10%), clamav 0% (max 0%); sum of averages 161% of 400%.
Peak memory: postgres 2720 MiB, api 388 MiB, worker 291 MiB, pgbouncer 11 MiB, scheduler 208 MiB, clamav 1053 MiB.
PgBouncer: at most 0 clients waiting for a server connection (longest wait 0 s); Postgres: at most 3 active of 50 connections. api: at most 2 of its tenant pool in use and 0 requests waiting for one; event loop delay p99 up to 16 ms. 7 samples.

### attack-5000ip-40ps

Total: 3701 requests, 58.3 req/s achieved, p95 196.7 ms, errors 0%, dropped iterations 12; sign-ins {"200":61,"429":0,"other":0}; wrong passwords {"200":0,"401":2141,"429":249,"other":0} from 5000 address(es)

| Request | n    | p50 ms | p95 ms | p99 ms | max ms | errors % |
| ------- | ---- | ------ | ------ | ------ | ------ | -------- |
| login   | 61   | 81.2   | 267.8  | 637.7  | 855.7  | 0        |
| scan    | 705  | 18.7   | 141    | 380.2  | 595.2  | 0        |
| list    | 495  | 18.1   | 91.4   | 206.6  | 433.4  | 0        |
| attack  | 2390 | 71.6   | 215.5  | 489.4  | 746.2  | 0        |

CPU (100% = one core; the server has 4): postgres 34% (max 112%), api 212% (max 259%), worker 34% (max 94%), pgbouncer 13% (max 20%), scheduler 1% (max 10%), clamav 0% (max 0%); sum of averages 294% of 400%.
Peak memory: postgres 2665 MiB, api 462 MiB, worker 291 MiB, pgbouncer 13 MiB, scheduler 209 MiB, clamav 1053 MiB.
PgBouncer: at most 0 clients waiting for a server connection (longest wait 0 s); Postgres: at most 6 active of 46 connections. api: at most 3 of its tenant pool in use and 0 requests waiting for one; event loop delay p99 up to 24 ms. 7 samples.

### heavy-mix-50rps

Total: 5884 requests, 36.8 req/s achieved, p95 4759.1 ms, errors 0%, dropped iterations 259; check-out conflicts 0; exports queued 27, refused by the quota 0, ready after p50 2.1 s / max 17.6 s

| Request          | n    | p50 ms | p95 ms | p99 ms  | max ms  | errors % |
| ---------------- | ---- | ------ | ------ | ------- | ------- | -------- |
| scan             | 1137 | 76.5   | 6029.4 | 9347.2  | 11312.4 | 0        |
| detail           | 572  | 63.2   | 4349.8 | 8380.4  | 9711.8  | 0        |
| history          | 173  | 79     | 6546.2 | 9202.3  | 9819.4  | 0        |
| list             | 689  | 86.5   | 4564.8 | 8528.3  | 9717.5  | 0        |
| search           | 423  | 86.3   | 4842.3 | 9001.9  | 9758.6  | 0        |
| global-search    | 150  | 183.7  | 4284.2 | 7445.6  | 7867    | 0        |
| filter           | 458  | 129.8  | 5062.5 | 8733.6  | 9966.8  | 0        |
| dash-counts      | 241  | 182.8  | 5531.6 | 9730.7  | 24424.7 | 0        |
| dash-activity    | 165  | 142.5  | 5428.8 | 9461.6  | 9850.5  | 0        |
| summary          | 164  | 215.7  | 5434.1 | 8586.4  | 9101.4  | 0        |
| checkout         | 280  | 153.1  | 4828.7 | 8391.5  | 10130.2 | 0        |
| checkin          | 280  | 110.5  | 3585.4 | 9273.5  | 9913.3  | 0        |
| report-inventory | 83   | 333.2  | 7890.1 | 8456.4  | 8986.2  | 0        |
| report-overview  | 87   | 381.3  | 8251.1 | 13553.9 | 23973.4 | 0        |
| export           | 27   | 208.6  | 3554.7 | 6891    | 7963.4  | 0        |
| prices           | 293  | 45.2   | 2489.8 | 3977.4  | 5546.2  | 0        |
| login            | 57   | 306.4  | 7386.8 | 12488.9 | 13099   | 0        |

CPU (100% = one core; the server has 4): postgres 158% (max 278%), api 50% (max 183%), worker 56% (max 94%), pgbouncer 12% (max 19%), scheduler 2% (max 10%), clamav 0% (max 3%); sum of averages 278% of 400%.
Peak memory: postgres 2921 MiB, api 379 MiB, worker 306 MiB, pgbouncer 9 MiB, scheduler 220 MiB, clamav 1031 MiB.
PgBouncer: at most 1 clients waiting for a server connection (longest wait 0 s); Postgres: at most 19 active of 29 connections. 20 samples.

### mix-50rps

Total: 15430 requests, 49.5 req/s achieved, p95 177 ms, errors 0%, dropped iterations 12; check-out conflicts 0; exports queued 10, refused by the quota 0, ready after p50 2 s / max 4.1 s

| Request          | n    | p50 ms | p95 ms | p99 ms | max ms | errors % |
| ---------------- | ---- | ------ | ------ | ------ | ------ | -------- |
| scan             | 3600 | 18.6   | 74.9   | 190.3  | 2443   | 0        |
| detail           | 1785 | 15.5   | 69.8   | 193.2  | 1427.1 | 0        |
| history          | 615  | 16.6   | 75.7   | 187.6  | 548.1  | 0        |
| list             | 1951 | 16.9   | 86.6   | 199.5  | 1089.9 | 0        |
| search           | 1133 | 16.5   | 122.1  | 314.5  | 973.1  | 0        |
| global-search    | 517  | 29.9   | 288    | 482.4  | 864.6  | 0        |
| filter           | 1348 | 34     | 335.5  | 633.3  | 1748.4 | 0        |
| dash-counts      | 527  | 33.5   | 279.7  | 725.1  | 1783.1 | 0        |
| dash-activity    | 410  | 24.6   | 165.3  | 568.1  | 3201.1 | 0        |
| summary          | 412  | 39     | 568.4  | 1598.5 | 2828.3 | 0        |
| checkout         | 748  | 34     | 163.7  | 604    | 1366.5 | 0        |
| checkin          | 748  | 30.8   | 120.8  | 577.2  | 1994.5 | 0        |
| report-inventory | 71   | 101.8  | 1991.9 | 2870.3 | 3848.4 | 0        |
| report-overview  | 80   | 101.8  | 1677.5 | 2328.9 | 2543.2 | 0        |
| export           | 10   | 109.7  | 315.7  | 327.5  | 330.5  | 0        |
| prices           | 899  | 13.9   | 81.3   | 545.7  | 1338.7 | 0        |
| login            | 150  | 110.4  | 368.1  | 1892.9 | 2537.3 | 0        |

CPU (100% = one core; the server has 4): postgres 104% (max 222%), api 51% (max 158%), worker 44% (max 84%), pgbouncer 12% (max 19%), scheduler 3% (max 12%), clamav 0% (max 3%); sum of averages 214% of 400%.
Peak memory: postgres 2841 MiB, api 372 MiB, worker 291 MiB, pgbouncer 12 MiB, scheduler 214 MiB, clamav 1050 MiB.
PgBouncer: at most 0 clients waiting for a server connection (longest wait 0 s); Postgres: at most 15 active of 51 connections. api: at most 8 of its tenant pool in use and 0 requests waiting for one; event loop delay p99 up to 18 ms. 35 samples.

### pool10-mix-50rps

Total: 9444 requests, 43.8 req/s achieved, p95 127.8 ms, errors 0%, dropped iterations 4; check-out conflicts 0; exports queued 7, refused by the quota 0, ready after p50 2 s / max 6.1 s

| Request          | n    | p50 ms | p95 ms | p99 ms | max ms | errors % |
| ---------------- | ---- | ------ | ------ | ------ | ------ | -------- |
| scan             | 2161 | 17.1   | 54.5   | 82.2   | 292.5  | 0        |
| detail           | 1104 | 14.1   | 46.5   | 75.2   | 903.4  | 0        |
| history          | 337  | 16.5   | 68.3   | 135.6  | 305.8  | 0        |
| list             | 1171 | 15.7   | 63.3   | 117.4  | 2339.9 | 0        |
| search           | 707  | 14.8   | 82.7   | 221.1  | 1333.9 | 0        |
| global-search    | 284  | 25     | 265.8  | 495.1  | 2070.9 | 0        |
| filter           | 811  | 28.6   | 282.8  | 402.9  | 2128.8 | 0        |
| dash-counts      | 322  | 22.8   | 213.3  | 641.3  | 2866.6 | 0        |
| dash-activity    | 250  | 21.6   | 109    | 258.2  | 1422.8 | 0        |
| summary          | 239  | 30.8   | 535.4  | 722.3  | 1262.5 | 0        |
| checkout         | 449  | 32.5   | 106.4  | 296.2  | 1415.1 | 0        |
| checkin          | 449  | 28.4   | 79.3   | 231    | 621.4  | 0        |
| report-inventory | 47   | 78.1   | 1854.4 | 1952   | 1962.8 | 0        |
| report-overview  | 43   | 106.1  | 1559   | 1725.3 | 1736.5 | 0        |
| export           | 7    | 69.6   | 276.8  | 341.2  | 357.3  | 0        |
| prices           | 539  | 13.5   | 43.9   | 173.6  | 1442.3 | 0        |
| login            | 91   | 102.8  | 311.1  | 882.8  | 2636.4 | 0        |

CPU (100% = one core; the server has 4): postgres 107% (max 206%), api 45% (max 148%), worker 31% (max 100%), pgbouncer 10% (max 20%), scheduler 2% (max 11%), clamav 0% (max 2%); sum of averages 195% of 400%.
Peak memory: postgres 2925 MiB, api 409 MiB, worker 327 MiB, pgbouncer 9 MiB, scheduler 206 MiB, clamav 1026 MiB.
PgBouncer: at most 0 clients waiting for a server connection (longest wait 0 s); Postgres: at most 6 active of 28 connections. 27 samples.

### logins-60ps

Total: 4716 requests, 72.1 req/s achieved, p95 2547.7 ms, errors 0%, dropped iterations 135; sign-ins {"200":3507,"429":0,"other":0}

| Request | n    | p50 ms | p95 ms | p99 ms | max ms | errors % |
| ------- | ---- | ------ | ------ | ------ | ------ | -------- |
| login   | 3507 | 629.7  | 2546.3 | 3171.8 | 3500.3 | 0        |
| scan    | 699  | 291    | 2605.9 | 2936.4 | 2997.8 | 0        |
| list    | 460  | 178.9  | 2524.3 | 2807.5 | 2860.7 | 0        |

CPU (100% = one core; the server has 4): postgres 62% (max 94%), api 221% (max 245%), worker 17% (max 54%), pgbouncer 17% (max 24%), scheduler 2% (max 12%), clamav 0% (max 0%); sum of averages 319% of 400%.
Peak memory: postgres 2674 MiB, api 412 MiB, worker 291 MiB, pgbouncer 12 MiB, scheduler 209 MiB, clamav 1053 MiB.
PgBouncer: at most 1 clients waiting for a server connection (longest wait 0 s); Postgres: at most 22 active of 50 connections. api: at most 20 of its tenant pool in use and 84 requests waiting for one; event loop delay p99 up to 31 ms. 8 samples.

### mix-60rps

Total: 17842 requests, 56.7 req/s achieved, p95 9836.5 ms, errors 0%, dropped iterations 551; check-out conflicts 0; exports queued 10, refused by the quota 0, ready after p50 2.6 s / max 13.4 s

| Request          | n    | p50 ms | p95 ms  | p99 ms  | max ms  | errors % |
| ---------------- | ---- | ------ | ------- | ------- | ------- | -------- |
| scan             | 4179 | 49.3   | 10239.1 | 11592.2 | 11950.3 | 0        |
| detail           | 2073 | 43.3   | 10264.3 | 11500.1 | 11810   | 0        |
| history          | 713  | 54     | 9239.9  | 11503.8 | 11675.3 | 0        |
| list             | 2264 | 53     | 10193.1 | 11517.2 | 11879.8 | 0        |
| search           | 1369 | 61.9   | 9853.8  | 11562.2 | 11935.6 | 0        |
| global-search    | 546  | 104.4  | 10633   | 11553.3 | 13035.4 | 0        |
| filter           | 1566 | 107.8  | 10203.9 | 11683.2 | 13375.9 | 0        |
| dash-counts      | 597  | 135    | 10720.7 | 11696.3 | 12495.1 | 0        |
| dash-activity    | 527  | 83.9   | 9032.9  | 11080.4 | 11660.8 | 0        |
| summary          | 443  | 114.5  | 10565.7 | 11582.7 | 11850.9 | 0        |
| checkout         | 849  | 100.1  | 10145   | 11963.3 | 12199.2 | 0        |
| checkin          | 849  | 86.6   | 9659.2  | 11762.4 | 12278   | 0        |
| report-inventory | 100  | 345.6  | 14806.4 | 15443.5 | 15554.3 | 0        |
| report-overview  | 74   | 404.8  | 13723.3 | 14463.9 | 14895   | 0        |
| export           | 10   | 211.6  | 7988.4  | 9871.8  | 10342.7 | 0        |
| prices           | 1079 | 45.7   | 407.9   | 548.8   | 1082.6  | 0        |
| login            | 179  | 255.9  | 4318.8  | 4805.3  | 5345.2  | 0        |

CPU (100% = one core; the server has 4): postgres 142% (max 265%), api 75% (max 176%), worker 39% (max 79%), pgbouncer 16% (max 26%), scheduler 4% (max 17%), clamav 0% (max 5%); sum of averages 276% of 400%.
Peak memory: postgres 2855 MiB, api 426 MiB, worker 295 MiB, pgbouncer 12 MiB, scheduler 184 MiB, clamav 1050 MiB.
PgBouncer: at most 0 clients waiting for a server connection (longest wait 0 s); Postgres: at most 19 active of 46 connections. api: at most 20 of its tenant pool in use and 515 requests waiting for one; event loop delay p99 up to 75 ms. 34 samples.

### mix-80rps

Total: 24000 requests, 74.5 req/s achieved, p95 2010.5 ms, errors 0%, dropped iterations 401; check-out conflicts 0; exports queued 11, refused by the quota 0, ready after p50 2.1 s / max 6.2 s

| Request          | n    | p50 ms | p95 ms | p99 ms | max ms | errors % |
| ---------------- | ---- | ------ | ------ | ------ | ------ | -------- |
| scan             | 5646 | 38.7   | 2079.8 | 5174.5 | 7260.8 | 0        |
| detail           | 2814 | 34     | 2060.5 | 5621.2 | 6955.6 | 0        |
| history          | 963  | 39.3   | 2621.5 | 4689.3 | 6837.9 | 0        |
| list             | 3067 | 41.5   | 2115.3 | 5546   | 7150.5 | 0        |
| search           | 1816 | 41.3   | 2192   | 5131.4 | 6931.2 | 0        |
| global-search    | 777  | 74.3   | 2211   | 5869.3 | 6903.9 | 0        |
| filter           | 2122 | 70.6   | 2420.3 | 5604.8 | 7576.3 | 0        |
| dash-counts      | 840  | 72.6   | 2951.9 | 5206.9 | 7286.8 | 0        |
| dash-activity    | 680  | 60.5   | 2140.9 | 5807.7 | 6649.1 | 0        |
| summary          | 604  | 70.9   | 2830.6 | 5585.2 | 7382.7 | 0        |
| checkout         | 1169 | 78     | 2320.3 | 5300.3 | 7473.4 | 0        |
| checkin          | 1169 | 62.7   | 1492.7 | 4612.5 | 7203.3 | 0        |
| report-inventory | 115  | 187.8  | 3796   | 5590.5 | 7230.1 | 0        |
| report-overview  | 122  | 178.3  | 4986.7 | 8137.3 | 8619.4 | 0        |
| export           | 11   | 128.6  | 3709.8 | 5005.2 | 5329.1 | 0        |
| prices           | 1433 | 29.4   | 499.7  | 1108.9 | 3061   | 0        |
| login            | 239  | 170.2  | 2422.2 | 3930.4 | 4432.2 | 0        |

CPU (100% = one core; the server has 4): postgres 143% (max 250%), api 77% (max 131%), worker 38% (max 79%), pgbouncer 15% (max 24%), scheduler 3% (max 21%), clamav 0% (max 1%); sum of averages 276% of 400%.
Peak memory: postgres 2914 MiB, api 396 MiB, worker 263 MiB, pgbouncer 12 MiB, scheduler 190 MiB, clamav 1036 MiB.
PgBouncer: at most 0 clients waiting for a server connection (longest wait 0 s); Postgres: at most 10 active of 47 connections. api: at most 20 of its tenant pool in use and 265 requests waiting for one; event loop delay p99 up to 73 ms. 36 samples.

### pool10-mix-80rps

Total: 14461 requests, 74.8 req/s achieved, p95 4123.5 ms, errors 0%, dropped iterations 334; check-out conflicts 0; exports queued 7, refused by the quota 0, ready after p50 3.2 s / max 9.3 s

| Request          | n    | p50 ms | p95 ms | p99 ms  | max ms  | errors % |
| ---------------- | ---- | ------ | ------ | ------- | ------- | -------- |
| scan             | 3371 | 89.7   | 4253.4 | 5816.2  | 6228.9  | 0        |
| detail           | 1724 | 71.4   | 4117   | 5804.8  | 6132.8  | 0        |
| history          | 524  | 79     | 4619.3 | 5719.9  | 6159    | 0        |
| list             | 1827 | 86.5   | 4203.2 | 5813.7  | 6178.7  | 0        |
| search           | 1097 | 92.3   | 4219.1 | 5812.3  | 6130.2  | 0        |
| global-search    | 448  | 157.7  | 4695.9 | 6070.7  | 6359    | 0        |
| filter           | 1263 | 190    | 4521.2 | 5967.7  | 7249.7  | 0        |
| dash-counts      | 504  | 192    | 4447   | 5859    | 6602.5  | 0        |
| dash-activity    | 377  | 109    | 4001.8 | 5847.4  | 6233.3  | 0        |
| summary          | 382  | 297.2  | 4912.9 | 6051.9  | 6915.9  | 0        |
| checkout         | 688  | 140.3  | 4174.8 | 5913.1  | 6343.6  | 0        |
| checkin          | 688  | 112.7  | 4041.2 | 5791.7  | 6322.5  | 0        |
| report-inventory | 74   | 452.1  | 6695.2 | 7934.6  | 7967.2  | 0        |
| report-overview  | 66   | 493.3  | 5526.7 | 10182.3 | 12608.3 | 0        |
| export           | 7    | 145.7  | 2841.7 | 3570.9  | 3753.2  | 0        |
| prices           | 865  | 39.1   | 104.3  | 183.2   | 324.8   | 0        |
| login            | 145  | 260.8  | 1769.7 | 2352.8  | 2454.8  | 0        |

CPU (100% = one core; the server has 4): postgres 187% (max 243%), api 77% (max 173%), worker 48% (max 104%), pgbouncer 19% (max 25%), scheduler 4% (max 22%), clamav 0% (max 2%); sum of averages 335% of 400%.
Peak memory: postgres 2813 MiB, api 430 MiB, worker 333 MiB, pgbouncer 11 MiB, scheduler 221 MiB, clamav 1019 MiB.
PgBouncer: at most 9 clients waiting for a server connection (longest wait 0 s); Postgres: at most 10 active of 29 connections. api: at most 10 of its tenant pool in use and 299 requests waiting for one; event loop delay p99 up to 34 ms. 22 samples.

### two-api-mix-80rps

Total: 23072 requests, 68.8 req/s achieved, p95 14475.4 ms, errors 37.348%, dropped iterations 1125; check-out conflicts 274; exports queued 9, refused by the quota 0, ready after p50 14.6 s / max 34.6 s

| Request          | n    | p50 ms  | p95 ms  | p99 ms  | max ms  | errors % |
| ---------------- | ---- | ------- | ------- | ------- | ------- | -------- |
| scan             | 5495 | 11951.7 | 14467.3 | 15028.8 | 15809.9 | 41.019   |
| detail           | 2697 | 11857.5 | 14310   | 14870.8 | 15435.1 | 42.714   |
| history          | 974  | 12035   | 14320.5 | 14854.6 | 15418.2 | 40.657   |
| list             | 2988 | 11936.7 | 14330.3 | 14979   | 15767   | 40.395   |
| search           | 1798 | 11948.5 | 14375.6 | 14964   | 20289.8 | 41.935   |
| global-search    | 728  | 11934.8 | 14731.6 | 15736.7 | 18922.1 | 42.17    |
| filter           | 2068 | 11986.8 | 14671.5 | 16263.5 | 19660.8 | 40.426   |
| dash-counts      | 854  | 12092.2 | 14638.4 | 15455.7 | 16894   | 43.443   |
| dash-activity    | 595  | 11859.6 | 14304.7 | 15142.2 | 15856.4 | 43.529   |
| summary          | 619  | 11995   | 14832.3 | 16950.3 | 19526.4 | 39.742   |
| checkout         | 968  | 12185.3 | 14836.2 | 15510.2 | 16375.2 | 38.223   |
| checkin          | 968  | 12052.9 | 14623.2 | 15459.5 | 16298.7 | 33.471   |
| report-inventory | 125  | 15080.2 | 20417.8 | 27251.6 | 30320.7 | 46.4     |
| report-overview  | 102  | 13301.8 | 19126.7 | 34175.4 | 34655.8 | 50       |
| export           | 11   | 11475.8 | 14047.5 | 14219.1 | 14262   | 18.182   |
| prices           | 1435 | 234.5   | 787.3   | 1458    | 3561    | 0        |
| login            | 235  | 5322    | 6530.3  | 7081.7  | 7934.2  | 11.064   |

CPU (100% = one core; the server has 4): postgres 157% (max 232%), api 82% (max 173%), worker 33% (max 52%), pgbouncer 23% (max 30%), scheduler 5% (max 32%), clamav 1% (max 5%), api2 71% (max 107%); sum of averages 372% of 400%.
Peak memory: postgres 2911 MiB, api 353 MiB, worker 266 MiB, pgbouncer 12 MiB, scheduler 184 MiB, clamav 1050 MiB, api2 347 MiB.
PgBouncer: at most 15 clients waiting for a server connection (longest wait 0 s); Postgres: at most 14 active of 50 connections. api: at most 12 of its tenant pool in use and 474 requests waiting for one; event loop delay p99 up to 148 ms. 30 samples.

### mix-100rps

Total: 28795 requests, 89 req/s achieved, p95 14691 ms, errors 16.204%, dropped iterations 1407; check-out conflicts 173; exports queued 10, refused by the quota 0, ready after p50 2.5 s / max 16.5 s

| Request          | n    | p50 ms  | p95 ms  | p99 ms  | max ms  | errors % |
| ---------------- | ---- | ------- | ------- | ------- | ------- | -------- |
| scan             | 6872 | 9654.3  | 14693   | 15100   | 15494.6 | 18.466   |
| detail           | 3412 | 9667.5  | 14640.8 | 15045.5 | 15337.4 | 16.764   |
| history          | 1170 | 9709.8  | 14582.9 | 15027.8 | 15243.6 | 18.718   |
| list             | 3722 | 9653.6  | 14666.7 | 15087.8 | 16602.6 | 17.329   |
| search           | 2149 | 9621.8  | 14671.8 | 15109.1 | 16429.2 | 17.729   |
| global-search    | 1000 | 9691.1  | 14785.9 | 15293.1 | 16397.1 | 17.5     |
| filter           | 2577 | 9631.1  | 14799.7 | 15522.6 | 16839.6 | 17.307   |
| dash-counts      | 988  | 9576.7  | 14689.3 | 15235.8 | 19593.4 | 17.004   |
| dash-activity    | 781  | 9889.2  | 14685.2 | 15072.5 | 17709   | 17.157   |
| summary          | 809  | 9471    | 14844.8 | 15771.6 | 16699.5 | 17.8     |
| checkout         | 1250 | 8536.4  | 14828.6 | 15274.3 | 16045.6 | 15.6     |
| checkin          | 1250 | 9135.3  | 14750.2 | 15231.6 | 16067.4 | 18.24    |
| report-inventory | 148  | 9610.3  | 19082   | 23840.1 | 26327.7 | 26.351   |
| report-overview  | 136  | 11984.1 | 20084.6 | 23197.9 | 31687.7 | 21.324   |
| export           | 14   | 5105.9  | 15004.2 | 15164.6 | 15204.7 | 28.571   |
| prices           | 1793 | 158.9   | 405     | 1028.2  | 2157.3  | 0        |
| login            | 295  | 4248.9  | 5840.2  | 6161.7  | 7383.1  | 4.407    |

CPU (100% = one core; the server has 4): postgres 209% (max 266%), api 95% (max 164%), worker 44% (max 78%), pgbouncer 19% (max 22%), scheduler 4% (max 21%), clamav 0% (max 3%); sum of averages 371% of 400%.
Peak memory: postgres 2828 MiB, api 482 MiB, worker 317 MiB, pgbouncer 12 MiB, scheduler 205 MiB, clamav 1036 MiB.
PgBouncer: at most 7 clients waiting for a server connection (longest wait 0 s); Postgres: at most 29 active of 48 connections. api: at most 20 of its tenant pool in use and 1211 requests waiting for one; event loop delay p99 up to 82 ms. 35 samples.

### pool10-mix-100rps

Total: 29682 requests, 87.7 req/s achieved, p95 8679.9 ms, errors 0%, dropped iterations 815; check-out conflicts 0; exports queued 14, refused by the quota 0, ready after p50 2.6 s / max 20 s

| Request          | n    | p50 ms | p95 ms  | p99 ms  | max ms  | errors % |
| ---------------- | ---- | ------ | ------- | ------- | ------- | -------- |
| scan             | 6995 | 988.9  | 8719    | 10055.3 | 10560.5 | 0        |
| detail           | 3501 | 1171   | 8712.3  | 10064.1 | 10469.2 | 0        |
| history          | 1162 | 541.4  | 8658.5  | 9886.3  | 10457.6 | 0        |
| list             | 3790 | 956.9  | 8708    | 10082.6 | 10481.8 | 0        |
| search           | 2235 | 923.1  | 8776.8  | 10024.2 | 10473.9 | 0        |
| global-search    | 970  | 1630.4 | 8615.7  | 10062.8 | 11224   | 0        |
| filter           | 2622 | 1067.8 | 8756.7  | 10075.9 | 10989.3 | 0        |
| dash-counts      | 1029 | 1037.9 | 8786.7  | 9793.7  | 10660.9 | 0        |
| dash-activity    | 819  | 793.1  | 8775.8  | 10178   | 11001.2 | 0        |
| summary          | 775  | 1490.5 | 8888.9  | 10061.6 | 10669.3 | 0        |
| checkout         | 1421 | 931.9  | 8736.2  | 10080.8 | 10542.7 | 0        |
| checkin          | 1421 | 826.6  | 8589.2  | 9740    | 10627   | 0        |
| report-inventory | 154  | 3276.3 | 12372.2 | 14372.7 | 14567.8 | 0        |
| report-overview  | 136  | 1408.7 | 12007.5 | 12983.3 | 13338.3 | 0        |
| export           | 14   | 1155.9 | 8826.8  | 9031.8  | 9083.1  | 0        |
| prices           | 1789 | 46.7   | 211.4   | 1705.1  | 3990.9  | 0        |
| login            | 298  | 662.6  | 3641    | 4643.6  | 5952.1  | 0        |

CPU (100% = one core; the server has 4): postgres 190% (max 271%), api 81% (max 145%), worker 38% (max 89%), pgbouncer 17% (max 26%), scheduler 3% (max 17%), clamav 0% (max 4%); sum of averages 329% of 400%.
Peak memory: postgres 2872 MiB, api 445 MiB, worker 336 MiB, pgbouncer 10 MiB, scheduler 212 MiB, clamav 1026 MiB.
PgBouncer: at most 0 clients waiting for a server connection (longest wait 0 s); Postgres: at most 19 active of 28 connections. 41 samples.
