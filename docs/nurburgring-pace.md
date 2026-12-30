# Nürburgring AI calibration · 2026-12-30

## Race selection

- GP-Strecke offers a 61-place GT3 field and a separate 38-place GT4 field. Counts come from the [2025 GT World Challenge entry check](https://www.gt-world-challenge-europe.com/documents/notice/9883/61-68b29b952a5cb5786ef8286c-30-08-2025-06-35.pdf) and [GT4 European Series race sheet](https://www.gt4europeanseries.com/images/results/68/GTWCEU_GT4%20Nu%CC%88rburgring_R1_ResultList_1.0.PDF). These are simulated teams and individual qualifying laps.
- The 24h layout offers the two categories supported by our GT cars. The [2025 final results by class](https://www.24h-rennen.de/wp-content/uploads/ergebnisse/2025-ADAC-RAVENOL-24h-Nuerburgring/43_24h_Race_Result_Class_Final.pdf) list 26 SP9 and 9 SP10 starters. The player takes one place. Cup cars, TCR, production classes and other entries are outside this 35-car subset. Stints use the selected race distance and the existing open pit rules.
- Standalone Nordschleife races are custom. The [NLS course](https://www.nuerburgring-langstrecken-serie.de/language/de/der-nuerburgring/) includes the GP sprint section and covers 24.358 km. A [full Nordschleife lap](https://www.nuerburgring.de/info/nuerburgring/records?locale=de) covers 20.832 km. Neither is interchangeable with a 24h lap. Road-car records and bridge-to-gantry laps were excluded.
- All three keep duels and single-class custom races. The GP has historical F1 and WEC timing references. The modern Hypercar and GTP cars use estimates even on the GP circuit.

## Dry benchmark

Each cell gives a flying qualifying lap followed by race lap two in a four-lap sprint. Times come from the game at 30 simulation steps per second, seed 33, one clear-air AI, with normal fuel, tyre, driver and braking models. The qualifying car leaves its box and completes an outlap. The race car starts from the grid. Results use the first catalog model of each class.

| Class | GP-Strecke | Nordschleife | 24h layout |
| --- | --- | --- | --- |
| GT3 | 1:54.40 / 1:56.30 | 6:37.07 / 6:45.00 | 8:12.27 / 8:22.77 |
| GT4 | 2:03.23 / 2:05.37 | 7:15.90 / 7:24.97 | 9:00.47 / 9:11.87 |
| Formula 1 | 1:25.23 / 1:28.93 | 5:28.47 / 5:45.93 | 6:40.00 / 7:01.53 |
| Hypercar | 1:41.30 / 1:43.50 | 5:55.03 / 6:03.47 | 7:19.73 / 7:30.30 |
| GTP | 1:41.30 / 1:43.50 | 5:55.03 / 6:03.47 | 7:19.73 / 7:30.30 |
| LMP2 | 1:45.03 / 1:48.67 | 6:09.93 / 6:20.60 | 7:38.37 / 7:52.67 |
| LMP3 | 1:50.47 / 1:52.43 | 6:26.93 / 6:34.97 | 7:58.53 / 8:08.43 |

## Published comparisons

Race fastest laps provide a speed reference. Regular traffic laps, stint averages and fastest laps are different measurements.

| Layout and class | Qualifying reference | Race reference |
| --- | --- | --- |
| GP Formula 1 | [2020 Eifel pole 1:25.269](https://www.formula1.com/en/results/2020/races/1055/germany/qualifying) | [Hamilton’s median over laps 54–59 was 1:29.147](https://www.fia.com/sites/default/files/2020_11_ger_f1_r0_timing_racelapanalysis_v01.pdf). The game uses a different generation of cars. |
| GP GT3 | [2025 Q1 1:54.290](https://www.gt-world-challenge-europe.com/results/2025/n%C3%BCrburgring/qualifying-1) | [Winning BMW’s best 1:56.765](https://www.gt-world-challenge-europe.com/results/2025/n%C3%BCrburgring/main-race) |
| GP GT4 | [2025 Q1 2:03.189](https://www.gt4europeanseries.com/images/results/68/GTWCEU_GT4%20Nu%CC%88rburgring_Q1_ResultList_1.0.PDF) | [Race 1 fastest 2:05.144](https://www.gt4europeanseries.com/images/results/68/GTWCEU_GT4%20Nu%CC%88rburgring_R1_ResultList_1.0.PDF) |
| GP LMP2 | [2017 WEC two-driver pole average 1:45.197](https://fiawec.alkamelsystems.com/Results/07_2017/04_NURBURGRING/175_FIA%20WEC/201707151525_Qualifying%20LMP1%20%26%20LMP2/03_ClassificationQPByClass_Qualifying%20LMP1%20%26%20LMP2.PDF) | [Winning Oreca’s best 1:47.850](https://fiawec.alkamelsystems.com/Results/07_2017/04_NURBURGRING/175_FIA%20WEC/201707161300_Race/Hour%206/05_Classification_Race_Hour%206.PDF) |
| GP LMP3 | [2023 Prototype Cup Germany Q2 1:50.479](https://res.cloudinary.com/adacmkv/image/upload/ADAC%20Motorsport/Ergebnisse/2023/PCG/06-Nuerburgring/Prototype_Cup_Germany_-_Zeittraining_2_kho0wp.pdf) | Estimated sprint pace |
| 24h SP9 | [2025 top qualifying 8:12.741](https://www.24h-rennen.de/en/2025/06/20/report-top-qualifying-2/) | [Winner’s best 8:15.386](https://www.24h-rennen.de/wp-content/uploads/ergebnisse/2025-ADAC-RAVENOL-24h-Nuerburgring/43_24h_Race_Result_Class_Final.pdf#page=16). Ordinary race pace is estimated. |
| 24h SP10 | [2025 Q1/Q2 9:00.245](https://www.24h-rennen.de/wp-content/uploads/ergebnisse/2025-ADAC-RAVENOL-24h-Nuerburgring/04_24h_Qualifying1%262_Result_Class_Final.pdf#page=9) | [Winner’s best 9:04.413](https://www.24h-rennen.de/wp-content/uploads/ergebnisse/2025-ADAC-RAVENOL-24h-Nuerburgring/43_24h_Race_Result_Class_Final.pdf#page=9). Ordinary race pace is estimated. |

All other combinations are extrapolations. The Nordschleife GT estimates use the combined course minus the approximate GP contribution. Modern prototypes and F1 on the long layouts use conservative grip and speed assumptions. The in-game spline lengths are 5,100 m, 20,703.5 m and 25,249.1 m. Timing alignment does not establish surveyed geometry or telemetry accuracy.

## Reproduce

Run each command from the project root.

- `node --import tsx scripts/bake-nurburgring-lines.ts` regenerates the signed racing-line fractions after a geometry change. It minimizes lateral bending over several distances inside the usable road, including across the timing line. AI and surface wear use the same reference. The line is computed from geometry without real driver GPS traces.
- `node --import tsx scripts/benchmark-nurburgring.ts` checks the driving corridor, fuel, speed and 21 qualifying/race pairs. Dry tolerance is 1.5% in qualifying and 2.5% in races against the configured references. The simulation never advances a car by a prescribed lap time.
- `node --import tsx scripts/test-nurburgring-grids.ts` runs live qualifying with full fields, checks timed laps and completes a three-lap SP9/SP10 race with separate class standings.
