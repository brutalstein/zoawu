"""Compose the cues in one list, with ACE-Step's own Python."""

import hashlib
import json
import os
from pathlib import Path
import sys
from contextlib import redirect_stdout
from tempfile import TemporaryDirectory
import wave

from audio import RATE, finish

STATES = {"calm", "tense", "hunted", "won", "lost"}
MODEL = "acestep-v15-turbo"


def kept(file, slip, order):
    try:
        had = json.loads(slip.read_text(encoding="utf-8"))
        return all(had.get(k) == v for k, v in order.items()) and had.get("sha256") == hashlib.sha256(file.read_bytes()).hexdigest()
    except (OSError, ValueError, AttributeError):
        return False


def open_model(root, model):
    sys.path.insert(0, str(root))
    import torch
    from loguru import logger
    from acestep.handler import AceStepHandler
    from acestep.inference import GenerationConfig, GenerationParams, generate_music
    from acestep.model_downloader import check_model_exists

    logger.remove()

    class LocalHandler(AceStepHandler):
        # The upstream precheck also fetches the language model.
        def _ensure_models_present(self, *, checkpoint_path, config_path, **_):
            for name in (config_path, "vae", "Qwen3-Embedding-0.6B"):
                if not check_model_exists(name, checkpoint_path):
                    return f"checkpoint {name} is missing", False

        def _sync_model_code_if_needed(self, config_path, checkpoint_path):
            # The installed checkout and its checkpoints are read-only here.
            pass

    cuda = torch.cuda.is_available()
    small = cuda and torch.cuda.get_device_properties(0).total_memory < 12 * 1024 ** 3
    if small:
        import torchao  # noqa: F401 (ACE-Step's INT8 loader needs it)
    handler = LocalHandler()
    os.environ["ACESTEP_CHECKPOINTS_DIR"] = str(root / "checkpoints")
    status, ready = handler.initialize_service(
        project_root=str(root), config_path=model, device="cuda" if cuda else "cpu",
        offload_to_cpu=small, quantization="int8_weight_only" if small else None,
        use_mlx_dit=False, vae_checkpoint="official",
    )
    if not ready:
        raise RuntimeError(status)

    def generate(cue):
        duration = cue["seconds"] + (240 / cue["bpm"] if cue["loop"] else 0)
        params = GenerationParams(
            caption=cue["caption"], lyrics="[Instrumental]", bpm=cue["bpm"], keyscale=cue["key"],
            timesignature="4", duration=max(10, duration), seed=cue["seed"], thinking=False,
            use_cot_caption=False, use_cot_metas=False, use_cot_language=False,
            enable_normalization=False,
        )
        result = generate_music(handler, None, params, GenerationConfig(batch_size=1, use_random_seed=False, seeds=[cue["seed"]]))
        if not result.success or not result.audios:
            raise RuntimeError(result.error or "no audio came back")
        audio = result.audios[0]
        return finish(audio["tensor"].detach().cpu().float().numpy(), audio["sample_rate"], cue["bpm"], cue["seconds"], cue["loop"])

    return generate


def store(file, slip, order, pcm):
    with TemporaryDirectory(dir=file.parent) as folder:
        wav, note = Path(folder) / "cue.wav", Path(folder) / "cue.json"
        with wave.open(str(wav), "wb") as out:
            out.setparams((2, 2, RATE, 0, "NONE", "not compressed"))
            out.writeframes(pcm.tobytes())
        note.write_text(json.dumps({**order, "sha256": hashlib.sha256(wav.read_bytes()).hexdigest()}, ensure_ascii=False), encoding="utf-8")
        wav.replace(file)
        note.replace(slip)


def main(list_path):
    model = os.environ["ZOAWU_MUSIC_MODEL"]
    if model != MODEL:
        raise ValueError(f"expected {MODEL}")
    cues = json.loads(list_path.read_text(encoding="utf-8"))
    generate = None
    failed = False
    with open(os.devnull, "w", encoding="utf-8") as quiet:
        for cue in cues:
            state = cue["id"]
            if state not in STATES:
                raise ValueError("unknown music state")
            file = list_path.with_name(state + ".wav")
            slip = file.with_suffix(".wav.json")
            order = {**cue, "model": model, "license": os.environ.get("ZOAWU_MUSIC_LICENSE", "unknown")}
            had = kept(file, slip, order)
            if not had:
                with redirect_stdout(quiet):
                    if generate is None:
                        generate = open_model(Path(os.environ["ZOAWU_MUSIC_ROOT"]).resolve(), model)
                    try:
                        store(file, slip, order, generate(cue))
                    except Exception as error:
                        print(f"{state}: {error}", file=sys.stderr)
                        failed = True
                        continue
            print(json.dumps({"id": state, "kept": had}), flush=True)
    return int(failed)


if __name__ == "__main__":
    try:
        sys.exit(main(Path(sys.argv[1]).resolve()))
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
