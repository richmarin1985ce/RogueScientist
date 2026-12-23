# RS-001: Ear-mounted acoustic sensing feasibility

Independent research project. No human ultrasound exposure or stimulation. No claims of thought decoding.

## Objective
Quantify whether consumer earbuds can provide useful passive physiological signals, and compare against simulated ultrasound and ear-EEG controls.

## Laboratory prompt
Reproduce the published baseline at https://github.com/adamcohenhillel/ultrasound-brain-sensing-simulator. Record upstream revision, dependencies, seeds, sensitivity, false-positive rates and uncertainty. Compare consumer audio bandwidth and acoustic coupling against the baseline. Use synthetic signals and nonliving phantoms only. Report negative results. Do not optimize human exposure or stimulation. Use supervised permission mode and free compute only unless separately authorized.

## First baseline
Run `python3 research/RS-001/baseline.py` from the repository root. This dependency-free analytic comparison is not a k-Wave reproduction or a device measurement.

## Native laboratory
Follow the upstream README to install Bun and RogueScientist on a supported platform. Select Laboratory mode and supervised permissions, then submit the prompt above. Linux compatibility remains unverified.
