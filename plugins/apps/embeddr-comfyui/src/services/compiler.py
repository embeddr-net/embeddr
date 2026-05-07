from typing import Any, Dict, List, Union
import logging
import os
import shutil
from pathlib import Path

logger = logging.getLogger("embeddr.comfy.compiler")


class ComfyGraphCompiler:
    def __init__(self, client):
        """
        :param client: An instance of ComfyClient to handle image uploads if necessary.
        """
        self.client = client

    async def compile(self, workflow: Dict[str, Any], inputs: Dict[str, Any]) -> Dict[str, Any]:
        """
        Compiles an Embeddr-parameterized workflow into a runnable ComfyUI API prompt.

        :param workflow: The base ComfyUI API JSON (flattened dict of nodes).
        :param inputs: A dictionary of { "node_id.field": value } or { "input_name": value } mapping 
                       to the exposed inputs of the workflow.

                       If the keys match "exposed_inputs" definitions (e.g. "seed", "input_image"),
                       we need the mapping definition to know which node/field to target.

                       For now, let's assume `inputs` are keyed by the internal node-param IDs 
                       OR that we have a mapping provided.

                       actually, typically the Artifact metadata has:
                       inputs: { "seed": { "node_id": "3", "field": "inputs.seed" } }

                       So we need the mapping passed in or embedded.

        For this first pass, let's assume the caller has resolved `inputs` to a structure like:
        {
            "3": { "inputs": { "seed": 4040404 } },
            "5": { "inputs": { "image": <ArtifactObject or Path> } }
        }
        Wait, that's partial patching. 
        """

        # We need to perform a deep copy to avoid modifying the template
        import copy
        compiled_graph = copy.deepcopy(workflow)

        # Iterate over provided inputs and patch the graph
        for key, value in inputs.items():
            # Supported formats:
            # 1) "NodeID.Field" (e.g. "3.seed" or "3.inputs.seed")
            # 2) { "NodeID": { "field": value } }

            if isinstance(value, dict) and key in compiled_graph:
                for field_name, field_val in value.items():
                    if self._is_image_field(field_name, field_val):
                        filename = await self._upload_image_input(field_val)
                        compiled_graph[key]["inputs"][field_name] = filename
                    else:
                        compiled_graph[key]["inputs"][field_name] = field_val
                continue

            parts = key.split(".")
            if len(parts) < 2:
                logger.warning(
                    f"Invalid input key format '{key}'. Expected NodeID.Field")
                continue

            node_id = parts[0]
            field_name = parts[-1]

            if node_id not in compiled_graph:
                logger.warning(f"Node {node_id} not found in workflow")
                continue

            # Handle Image Inputs (Artifacts)
            if self._is_image_field(field_name, value):
                # Upload to Comfy and get filename
                filename = await self._upload_image_input(value)
                compiled_graph[node_id]["inputs"][field_name] = filename
            else:
                # Direct value injection
                compiled_graph[node_id]["inputs"][field_name] = value

        return compiled_graph

    def _is_image_field(self, field: str, value: Any) -> bool:
        # Heuristic: if field is "image" or value looks like a file path / Artifact
        if field == "image":
            return True
        # If value is a complex object (Artifact wrapper), treat as image
        if hasattr(value, "file_path") or hasattr(value, "original_path"):
            return True
        return False

    async def _upload_image_input(self, image_source: Any) -> str:
        """
        Uploads image to ComfyUI input directory and returns the filename.
        """
        # Unwrap Artifact if necessary
        path = None
        if isinstance(image_source, str):
            path = image_source
        elif hasattr(image_source, 'file_path'):
            path = image_source.file_path

        if not path or not os.path.exists(path):
            raise ValueError(f"Input image path does not exist: {path}")

        # Use client to upload
        # If client is None (offline mode?), we fail
        if self.client:
            filename = os.path.basename(path)
            # Read file efficiently
            # TODO: Async file read?
            with open(path, "rb") as f:
                image_data = f.read()

            resp = await self.client.upload_image(image_data, filename)
            # Comfy returns { "name": "filename.png", ... }
            return resp.get("name")

        return os.path.basename(path)  # Fallback? likely to fail in Comfy
