"""Analytic comparison only; not a device test or exposure model."""
import json


def baseline():
    c = 1540.0
    frequencies = [20000, 24000, 40000, 200000, 500000, 2000000]
    z_air, z_tissue = 415.0, 1.54e6
    transmission = 4*z_air*z_tissue/(z_air+z_tissue)**2
    return {"model": "ideal homogeneous medium", "air_tissue_power_fraction": transmission, "frequencies": [{"hz": f, "wavelength_mm": 1000*c/f, "half_wavelength_mm": 500*c/f} for f in frequencies], "limitations": ["No skull model", "No measured transducer response", "No neural decoding or exposure prediction"]}


if __name__ == '__main__':
    print(json.dumps(baseline(), indent=2))
