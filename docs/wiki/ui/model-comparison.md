# Choosing a local model: the comparison in settings

The **Local model** section of the settings contains a **"Which model should I use?"** comparison (issue #88). It lists the local models and runtimes measured in the text benchmark (issue #87) and shows conditional readings for the hardware you enter. Nothing in it downloads a model, selects or switches a model or runtime, or sends data anywhere. The comparison runs entirely in the popup. Its texts are shown in Portuguese or English according to the browser language. The rest of the settings page is still in Portuguese.

The default is offline mode: local AI runs only when you enable it, and the comparison does not change that.

## Where the data comes from

The rows come from one versioned file: `src/shared/benchmarks/local-models.json`. The benchmark tables in `docs/benchmarks/local-models.md` are written from the same measurements, so this guide and the interface show the same numbers. The file also defines how each metric is counted (`metricDefinitions`).

The measurements are synthetic: 12 synthetic fixtures, 60 requests per combination in 3 trials of 20 requests, on one development machine (Intel Core i5-12600KF, about 32 GB RAM, NVIDIA GeForce RTX 4060 with 8 GB dedicated VRAM). They are not a promise of accuracy on your mail.

## Reading a row

| Column | Meaning |
|---|---|
| Model and runtime | Model name and runtime (Ollama or llama.cpp). For a GGUF file, the original file name is shown for traceability. |
| Data | `Measured` (has a ranking result), `Interrupted` (the run did not finish, no ranking), `Incompatible` (this runtime build rejects the file), or `Not tested` (no measurement on this runtime). |
| Weights (estimated) | Estimated size of the model file in MiB. This is the only size compared with your hardware. |
| Schema valid | Schema-valid responses divided by successful responses. |
| Synthetic accuracy | Correct answers divided by successful responses. Responses outside the schema count as incorrect. |
| p50 warm | Median latency of the warm requests, which are all requests except the first of each trial. |
| Conditional reading | Recommendation label, notes about your hardware, and the caveats of that measurement. |

Latency is shown as measured. It is never converted into a RAM or VRAM requirement.

## Entering your hardware

- **Available RAM (MiB):** the memory you can give to the model. Leave it empty if unknown.
- **Dedicated VRAM (MiB):** the GPU memory. Leave it empty if unknown. Enter `0` if you have no dedicated GPU.
- **Shared memory or unified memory:** tick this for integrated GPUs or unified-memory systems. The comparison then says there is no measurement for this kind of memory.

Only whole numbers of MiB are accepted. Other input is rejected with a message under the fields.

## Filters

- **Runtime:** show all, only Ollama, or only llama.cpp.
- **Only measured in the ranking:** hide `Interrupted`, `Incompatible` and `Not tested` rows.
- **Only estimated weight size up to the entered VRAM:** keeps rows whose estimated model weight size is no larger than your VRAM. **It compares only the estimated size of the weights with the VRAM.** It does not measure or estimate the total memory use of the runtime (KV cache, buffers, and any part of the model that a runtime may keep in RAM). Compatibility is not guaranteed.

## What the notes do and do not mean

- A note that the estimated weight size is larger than your VRAM compares only that file size with the VRAM you entered. The total runtime memory use was not measured.
- A note that the estimated weight size does not exceed your VRAM does not mean the model will run. KV cache, buffers and total runtime memory use were not measured.
- A note that the estimated weight size is larger than your RAM compares only the file size.
- Compatibility is not guaranteed for any row, on your computer or on any other.

## Recommendation labels

The labels reflect the measurements in this release only. Each one has a standard identifier in the data:

| Identifier | Label (en / pt) | Models in this release |
|---|---|---|
| `recommended` | Recommended / Recomendado | Gemma 4 E4B on Ollama. Schema valid and synthetic accuracy 100%, warm p50 6.9 s. |
| `fast_alternative` | Fast alternative / Alternativa rápida | Qwen3 4B on Ollama. Synthetic accuracy 91.7%, warm p50 5.5 s. |
| `resource_intensive` | Resource-intensive / Alto consumo de recursos | Gemma 4 26B on Ollama and llama.cpp. No observed accuracy improvement over Gemma 4 E4B, and a higher resource cost. |
| `low_priority` | Lower priority / Baixa prioridade | Qwen3.5 4B on Ollama. Synthetic accuracy 91.7%, warm p50 24.1 s. |
| `experimental` | Experimental / Experimental | A GGUF file of unverified provenance (see below). |
| `untested` | Not tested / Não testado | Qwen3.5 9B on Ollama. Candidate only: no measurement in this project. |

A label is a conditional reading, not a guarantee of compatibility or performance.

## The GGUF file of unverified provenance

The row labelled "GGUF file, unverified provenance" is the file `deepseek-ready-q4_k_m.gguf`, tested on llama.cpp. The name is kept only for traceability. It is **not** an official DeepSeek model and **not** an official Qwen3.5 9B model. Its provenance is not verified:

- Architecture in the file metadata: `qwen35`; about 9 billion parameters; quantization Q4_K_M.
- The metadata also declares a fine-tune (`UNCENSORED-heretic`) of a third-party base model and a source URL. These declarations were **not verified**.
- Licence: not verified, and not attributed to the file.
- Not recommended until its provenance and licence are reviewed.

## Recommendations on the models

- The measurements do not show a minimum hardware requirement. Latency is not converted into RAM or VRAM requirements.
- The model file size is not the runtime memory requirement.
- The vision models and the projector files are not covered by the text benchmark in this release.

## What this guide does not do

- It does not detect your hardware. You type the values.
- It does not download, install, select or switch a model or runtime.
- It does not change any setting, and it does not enable local AI.
- It does not send telemetry or any email content anywhere.

## Related

- [Benchmark methodology and results](../../benchmarks/local-models.md)
- [Local model settings](../index.md)
