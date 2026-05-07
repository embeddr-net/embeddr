from typing import Any, Dict, List, Optional
import logging
import re

# We need a robust structure for Workflow Metadata
# This should ideally populate the `metadata_json.interface` of the Artifact.


class ComfyWorkflowParser:
    def __init__(self, object_info: Dict[str, Any] = None):
        """
        :param object_info: The /object_info response from ComfyUI. 
                            Used to determine widget types and input requirements.
        """
        self.object_info = object_info or {}
        self.logger = logging.getLogger("embeddr.comfy.parser")

    @staticmethod
    def _parse_indexed_suffix(name: Any, prefix: str) -> Optional[int]:
        text = str(name or "")
        if not text.startswith(prefix):
            return None
        suffix = text[len(prefix):]
        try:
            value = int(suffix)
        except Exception:
            return None
        return value if value > 0 else None

    def _infer_lora_stack_indices(
        self,
        *,
        inputs_dict: Optional[Dict[str, Any]] = None,
        widgets_values: Optional[List[Any]] = None,
    ) -> List[int]:
        indices = set()

        for key in (inputs_dict or {}).keys():
            lora_idx = self._parse_indexed_suffix(key, "lora_")
            strength_idx = self._parse_indexed_suffix(key, "strength_")
            if lora_idx is not None:
                indices.add(lora_idx)
            if strength_idx is not None:
                indices.add(strength_idx)

        if isinstance(widgets_values, list) and widgets_values:
            pair_count = max(1, (len(widgets_values) + 1) // 2)
            indices.update(range(1, pair_count + 1))

        if not indices:
            return [1]
        return sorted(indices)

    def _append_lora_stack_inputs(
        self,
        exposed_inputs: List[Dict[str, Any]],
        *,
        node_id: str,
        title: str,
        indices: List[int],
        group: str = "LoRA Stack",
    ) -> None:
        for idx in indices:
            exposed_inputs.append({
                "node": node_id,
                "port": f"lora_{idx}",
                "label": f"{title} · LoRA {idx}",
                "type": "enum",
                "options_source": "comfy:loras",
                "group": group,
            })
            exposed_inputs.append({
                "node": node_id,
                "port": f"strength_{idx}",
                "label": f"{title} · Strength {idx}",
                "type": "float",
                "group": group,
            })

    @staticmethod
    def _dedupe_aliases(values: List[str]) -> List[str]:
        seen: set[str] = set()
        out: List[str] = []
        for value in values:
            text = str(value or "").strip()
            if not text:
                continue
            key = re.sub(r"[^a-z0-9]+", "", text.lower())
            if not key or key in seen:
                continue
            seen.add(key)
            out.append(text)
        return out

    @staticmethod
    def _strip_node_suffix(label: str, node_id: str) -> str:
        text = str(label or "").strip()
        suffix = f"({node_id})"
        if text.endswith(suffix):
            text = text[: -len(suffix)].rstrip(" .:-")
        return text.strip()

    def _build_exposed_input_aliases(
        self,
        exposed_input: Dict[str, Any],
        node_meta: Optional[Dict[str, str]] = None,
    ) -> List[str]:
        node_meta = node_meta or {}
        node_id = str(exposed_input.get("node") or "").strip()
        port = str(exposed_input.get("port") or "").strip()
        label = str(exposed_input.get("label") or "").strip()
        group = str(exposed_input.get("group") or "").strip()
        node_title = str(
            exposed_input.get("node_title")
            or node_meta.get("title")
            or ""
        ).strip()

        aliases: List[str] = []
        base_label = self._strip_node_suffix(label, node_id) if label else ""
        port_phrase = port.replace("_", " ").strip()

        if label:
            aliases.append(label)
        if base_label:
            aliases.append(base_label)
        if port:
            aliases.append(port)
        if port_phrase and port_phrase != port:
            aliases.append(port_phrase)
        if node_id and port:
            aliases.append(f"{node_id}.{port}")
        if node_title:
            aliases.append(node_title)
            if port:
                aliases.append(f"{node_title} {port_phrase or port}")
                aliases.append(f"{node_title}.{port}")
        if group and port:
            aliases.append(f"{group} {port_phrase or port}")
        if base_label and "·" in base_label:
            parts = [part.strip() for part in base_label.split("·") if part.strip()]
            aliases.extend(parts)
            if len(parts) >= 2:
                aliases.append(" ".join(parts))

        return self._dedupe_aliases(aliases)

    def _describe_exposed_input(
        self,
        exposed_input: Dict[str, Any],
        node_meta: Optional[Dict[str, str]] = None,
    ) -> str:
        node_meta = node_meta or {}
        node_id = str(exposed_input.get("node") or "").strip()
        port = str(exposed_input.get("port") or "").strip()
        label = str(exposed_input.get("label") or "").strip()
        node_title = str(
            exposed_input.get("node_title")
            or node_meta.get("title")
            or f"node {node_id}"
        ).strip()
        node_type = str(
            exposed_input.get("node_type")
            or node_meta.get("class_type")
            or ""
        ).strip()
        display = self._strip_node_suffix(label, node_id) if label else ""
        if not display:
            display = port.replace("_", " ").strip() or "workflow input"

        description = f"Set {display} for '{node_title}'"
        if node_type:
            description += f" ({node_type})"
        options_source = exposed_input.get("options_source")
        if options_source:
            description += f". Choose from {options_source}."
        elif exposed_input.get("type") == "enum":
            description += ". Choose one of the available values."
        return description

    def _finalize_exposed_inputs(
        self,
        exposed_inputs: List[Dict[str, Any]],
        *,
        node_meta_by_id: Dict[str, Dict[str, str]],
    ) -> List[Dict[str, Any]]:
        for exposed_input in exposed_inputs:
            node_id = str(exposed_input.get("node") or "")
            node_meta = node_meta_by_id.get(node_id, {})
            if node_meta.get("title") and not exposed_input.get("node_title"):
                exposed_input["node_title"] = node_meta["title"]
            if node_meta.get("class_type") and not exposed_input.get("node_type"):
                exposed_input["node_type"] = node_meta["class_type"]

            merged_aliases = list(exposed_input.get("aliases") or [])
            merged_aliases.extend(
                self._build_exposed_input_aliases(exposed_input, node_meta)
            )
            exposed_input["aliases"] = self._dedupe_aliases(merged_aliases)

            if not exposed_input.get("description"):
                exposed_input["description"] = self._describe_exposed_input(
                    exposed_input,
                    node_meta,
                )
        return exposed_inputs

    def convert_editor_to_api(self, graph: Dict[str, Any]) -> Dict[str, Any]:
        """
        Converts 'Editor' format (nodes, links, widgets_values) into 'API' format 
        (flattened nodes with named inputs).
        Supports subgraph/group node expansion.
        """
        api_graph = {}
        nodes = graph.get("nodes", [])
        links = graph.get("links", [])

        # Subgraph Definitions
        subgraphs = {}
        if "definitions" in graph and "subgraphs" in graph["definitions"]:
            for sg in graph["definitions"]["subgraphs"]:
                subgraphs[sg["id"]] = sg

        # 1. Build Global Link Map (Outer Graph)
        # Link ID -> (origin_node_id, origin_slot_idx)
        link_map = {}
        for link in links:
            # link: [id, origin_id, origin_slot, target_id, target_slot, type]
            if isinstance(link, dict):
                link_map[link.get("id")] = (
                    str(link.get("origin_id")), int(link.get("origin_slot")))
            elif isinstance(link, list) and len(link) >= 4:
                link_map[link[0]] = (str(link[1]), int(link[2]))

        # Helper: Find node by ID in a list
        def find_node(node_list: List[Dict], nid: str) -> Optional[Dict]:
            for n in node_list:
                if str(n.get("id")) == nid:
                    return n
            return None

        # Helper: Trace Source (Drill down through Groups)
        def trace_source(node: Dict, slot_idx: int, id_prefix: str = "") -> tuple[str, int]:
            class_type = node.get("type")
            node_id_local = str(node.get("id"))

            # 1. If Primitive, return self
            if class_type not in subgraphs:
                # Standard API format uses "prefix:id"
                final_id = f"{id_prefix}{node_id_local}" if id_prefix else node_id_local
                return (final_id, slot_idx)

            # 2. If Subgraph, drill down
            sg_def = subgraphs[class_type]
            output_node_id = str(sg_def.get("outputNode", {}).get("id", -20))

            # Find the internal link connected to this output slot on the boundary node
            # We need to look at INTERNAL links of the definition
            src_node_id = None
            src_slot = 0

            # Scan definition links to find what feeds the output node
            for l in sg_def.get("links", []):
                # Handle list vs dict format
                if isinstance(l, dict):
                    tgt = str(l.get("target_id"))
                    tgt_slot = int(l.get("target_slot"))
                    org = str(l.get("origin_id"))
                    org_slot = int(l.get("origin_slot"))
                else:
                    tgt = str(l[3])
                    tgt_slot = int(l[4])
                    org = str(l[1])
                    org_slot = int(l[2])

                if tgt == output_node_id and tgt_slot == slot_idx:
                    src_node_id = org
                    src_slot = org_slot
                    break

            if src_node_id:
                # Find the internal node object
                internal_node = find_node(sg_def.get("nodes", []), src_node_id)
                if internal_node:
                    # Recursive trace (construct prefix)
                    new_prefix = f"{id_prefix}{node_id_local}:" if id_prefix else f"{node_id_local}:"
                    return trace_source(internal_node, src_slot, new_prefix)

            # Fallback (Broken link inside group? Return group node logic)
            final_id = f"{id_prefix}{node_id_local}" if id_prefix else node_id_local
            return (final_id, slot_idx)

        # 2. Pre-resolve Root Links (Update link_map to point to primitives)
        for link_id, (src_id, src_slot) in list(link_map.items()):
            src_node = find_node(nodes, src_id)
            if src_node:
                real_src, real_slot = trace_source(src_node, src_slot, "")
                link_map[link_id] = (real_src, real_slot)

        # Helper to process a node (recursive)
        def process_node(node: Dict[str, Any], id_prefix: str = "", parent_scope_links: Dict[int, Any] = None):
            # parent_scope_links: Map of link_id -> (source_node_id, source_slot) valid in the parent scope
            if parent_scope_links is None:
                parent_scope_links = link_map

            node_id_raw = str(node.get("id"))
            # If inside a subgraph, prefix the ID. If root, keep as is.
            # ComfyUI API format uses "Outer:Inner" for nested nodes.
            # Root nodes are just "1", "2". Inner are "4:1".
            node_id = f"{id_prefix}{node_id_raw}" if id_prefix else node_id_raw
            class_type = node.get("type")

            # --- Check if Subgraph ---
            if class_type in subgraphs:
                # EXPAND SUBGRAPH
                subgraph_def = subgraphs[class_type]

                # 1. Build Link Map for THIS Subgraph instance
                sg_links = subgraph_def.get("links", [])
                sg_link_map = {}

                # --- PRE-RESOLVE INTERNAL LINKS ---
                # We need to map internal link IDs to (ResolvedSource, Slot)
                # Same logic as step 2 but for this scope

                # First pass: collect raw links
                raw_sg_links = {}  # id -> (org, slot)
                for sl in sg_links:
                    if isinstance(sl, dict):
                        sl_id = sl.get("id")
                        sl_origin = str(sl.get("origin_id"))
                        sl_origin_slot = int(sl.get("origin_slot"))
                    else:
                        sl_id = sl[0]
                        sl_origin = str(sl[1])
                        sl_origin_slot = int(sl[2])
                    raw_sg_links[sl_id] = (sl_origin, sl_origin_slot)

                # Input Node ID (usually -10)
                input_node_id = str(subgraph_def.get(
                    "inputNode", {}).get("id", -10))

                # Resolve external inputs for mapping boundary links later
                external_inputs = {}
                group_node_inputs = node.get("inputs", [])
                for inp in group_node_inputs:
                    inp_name = inp.get("name")
                    link_id = inp.get("link")
                    if link_id and link_id in parent_scope_links:
                        source = parent_scope_links[link_id]
                        external_inputs[inp_name] = source

                sg_inputs_def = subgraph_def.get("inputs", [])

                # Second pass: Process and Resolve
                for sl_id, (sl_origin, sl_origin_slot) in raw_sg_links.items():

                    if sl_origin == input_node_id:
                        # Link from Boundary -> Remap to External Source
                        if sl_origin_slot < len(sg_inputs_def):
                            input_name = sg_inputs_def[sl_origin_slot].get(
                                "name")
                            if input_name in external_inputs:
                                sg_link_map[sl_id] = external_inputs[input_name]
                    else:
                        # Link from Internal Node -> Trace Source
                        # Prefix for internal nodes is "CurrentNodeID:"
                        current_prefix = f"{node_id}:"
                        src_node_obj = find_node(
                            subgraph_def.get("nodes", []), sl_origin)

                        if src_node_obj:
                            # TRACE RECURSIVELY
                            real_src, real_slot = trace_source(
                                src_node_obj, sl_origin_slot, current_prefix)
                            sg_link_map[sl_id] = (real_src, real_slot)
                        else:
                            # Fallback
                            sg_link_map[sl_id] = (
                                f"{current_prefix}{sl_origin}", sl_origin_slot)

                # 4. Recursively process internal nodes
                for inner_node in subgraph_def.get("nodes", []):
                    process_node(
                        inner_node, id_prefix=f"{node_id}:", parent_scope_links=sg_link_map)

            else:
                # --- Normal Node Processing ---

                # 1. Resolve Inputs form Widgets
                node_def = self.object_info.get(class_type, {})
                api_inputs = {}
                widgets_values = node.get("widgets_values", [])

                # 3. Handle links (Connections)
                inputs_list = node.get("inputs", [])  # Connection slots
                linked_input_names = set()

                for inp in inputs_list:
                    name = inp.get("name")
                    link_id = inp.get("link")
                    if link_id and link_id in parent_scope_links:
                        # Resolved source from map (already namespaced/resolved)
                        src_node, src_slot = parent_scope_links[link_id]
                        api_inputs[name] = [src_node, src_slot]
                        linked_input_names.add(name)

                # 4. Map Widgets to Inputs
                # widgets_values only contains values for widget-type inputs
                # (INT, FLOAT, STRING, BOOLEAN, COMBO, etc.) — NOT connection-type
                # inputs (IMAGE, LATENT, MODEL, etc.). Connection inputs are
                # resolved via links and don't consume widget slots.
                #
                # Widget types that have widgets: anything that's a list with
                # a primitive type name or a COMBO options list.
                # Connection types: single uppercase string like "IMAGE", "LATENT"
                # that aren't INT/FLOAT/STRING/BOOLEAN/COMBO.
                _WIDGET_TYPES = {"INT", "FLOAT", "STRING", "BOOLEAN", "COMBO"}

                if node_def and widgets_values:
                    input_def = node_def.get("input", {})
                    required = input_def.get("required", {})

                    widget_idx = 0
                    for input_name, input_config in required.items():
                        input_type = input_config[0] if isinstance(input_config, (list, tuple)) and input_config else None

                        # Determine if this input has a widget
                        has_widget = False
                        if isinstance(input_type, str):
                            if input_type in _WIDGET_TYPES:
                                has_widget = True
                            elif isinstance(input_type, list):
                                # COMBO represented as list of options
                                has_widget = True
                        elif isinstance(input_type, list):
                            # Direct list of options = COMBO
                            has_widget = True

                        if not has_widget:
                            # Connection-only input — no widget slot consumed
                            continue

                        # Skip seed control widgets
                        while widget_idx < len(widgets_values):
                            val = widgets_values[widget_idx]
                            if isinstance(val, str) and val in ["fixed", "increment", "decrement", "randomize"]:
                                widget_idx += 1
                                continue
                            break

                        if input_name in linked_input_names:
                            # Linked widget: consume the slot but don't assign
                            widget_idx += 1
                            continue

                        if widget_idx < len(widgets_values):
                            api_inputs[input_name] = widgets_values[widget_idx]
                            widget_idx += 1

                # 5. Embeddr Fallbacks (artifact_id)
                if class_type in ["embeddr.LoadArtifact", "EmbeddrLoadArtifact"]:
                    if "artifact_id" not in api_inputs and len(widgets_values) > 0:
                        api_inputs["artifact_id"] = widgets_values[0]

                if class_type == "embeddr.LoRAStack":
                    lora_indices = self._infer_lora_stack_indices(
                        inputs_dict=api_inputs,
                        widgets_values=widgets_values,
                    )
                    for idx in lora_indices:
                        lora_pos = (idx - 1) * 2
                        strength_pos = lora_pos + 1
                        if lora_pos < len(widgets_values):
                            api_inputs[f"lora_{idx}"] = widgets_values[lora_pos]
                        else:
                            api_inputs.setdefault(f"lora_{idx}", "None")
                        if strength_pos < len(widgets_values):
                            api_inputs[f"strength_{idx}"] = widgets_values[strength_pos]
                        else:
                            api_inputs.setdefault(f"strength_{idx}", 1.0)

                api_graph[node_id] = {
                    "class_type": class_type,
                    "inputs": api_inputs
                }

        # Start Processing Root Nodes
        for node in nodes:
            process_node(node)

        return api_graph

    def parse(self, graph: Dict[str, Any]) -> Dict[str, Any]:
        """
        Parses a ComfyUI workflow (API format or Editor format) and returns
        Embeddr Artifact metadata interface (inputs, outputs).
        """
        # Distinguish format
        if "nodes" in graph and "links" in graph:
            result = self._parse_editor_format(graph)
        else:
            result = self._parse_api_format(graph)

        # Validation
        has_upload = False
        for out in result.get("exposed_outputs", []):
            if out.get("type") == "artifact_refs":
                has_upload = True

        if not has_upload:
            if "warnings" not in result:
                result["warnings"] = []
            result["warnings"].append(
                "No 'Embeddr Upload' node found. Artifacts generated by this workflow might not be saved.")

        return result

    def _parse_api_format(self, graph: Dict[str, Any]) -> Dict[str, Any]:
        """
        Parses keys as node_ids.
        API format is flattened, harder to derive exposure unless we use conventions.
        """
        # TODO: API format parsing is tricky for "Exposed" inputs because they are strictly values.
        # We rely on "Embeddr" specific nodes or heuristics.
        exposed_inputs = []
        exposed_outputs = []
        node_meta_by_id = {
            str(node_id): {
                "title": (node.get("_meta", {}) or {}).get(
                    "title",
                    f"{node.get('class_type')} {node_id}",
                ),
                "class_type": str(node.get("class_type") or ""),
            }
            for node_id, node in graph.items()
            if isinstance(node, dict)
        }

        for node_id, node in graph.items():
            class_type = node.get("class_type")
            _meta = node.get("_meta", {})
            title = _meta.get("title", f"{class_type} {node_id}")

            # --- Special Embeddr Nodes ---
            if class_type in ["EmbeddrLoadImage", "embeddr.LoadImage", "embeddr.LoadArtifact"]:
                exposed_inputs.append({
                    "node": node_id,
                    "port": "artifact_id",
                    "label": title,
                    "type": "artifact_refs",
                    "accepts": ["image/*"]
                })
            elif class_type in ["EmbeddrSaveImage", "embeddr.UploadArtifact"]:
                exposed_outputs.append({
                    "node": node_id,
                    "port": "artifact_ids",
                    "label": title,
                    "type": "artifact_refs"
                })
                # Always expose collection_ids for UploadArtifact
                exposed_inputs.append({
                    "node": node_id,
                    "port": "collection_ids",
                    "label": "Collection",
                    "type": "collection_id",
                    "group": "Upload"
                })

            # --- Primitives (Check class type for PrimitiveNode/String/etc) ---
            if class_type in [
                "PrimitiveNode",
                "PrimitiveStringMultiline",
                "PrimitiveInt",
                "PrimitiveFloat",
                "PrimitiveBoolean",
                "Note",
                "MarkdownNote",
            ]:
                # In API format, primitives usually have 'inputs' with 'value' or just widget values?
                # Actually API format usually compiles primitives down.
                # If they exist, they might have 'inputs' dict with 'value'.
                inputs_dict = node.get("inputs", {})
                # `False`/`0`/`""` are all valid defaults, so use key presence
                if "text" in inputs_dict:
                    widget_val = inputs_dict["text"]
                elif "value" in inputs_dict:
                    widget_val = inputs_dict["value"]
                elif "string" in inputs_dict:
                    widget_val = inputs_dict["string"]
                else:
                    widget_val = ""

                ptype = "string"
                if class_type == "PrimitiveInt":
                    ptype = "int"
                elif class_type == "PrimitiveFloat":
                    ptype = "float"
                elif class_type == "PrimitiveStringMultiline":
                    ptype = "string_multiline"
                elif class_type == "PrimitiveBoolean":
                    ptype = "boolean"

                exposed_inputs.append({
                    "node": node_id,
                    "port": "text" if "text" in inputs_dict else "value",
                    "label": title,
                    "type": ptype,
                    "default": widget_val,
                    "group": "Toggles" if ptype == "boolean" else "Primitives",
                    "exposure": 1,
                })

            # 2. Heuristics (Fallback)
            # Supplement with rich introspection for common node types
            inputs_dict = node.get("inputs", {})

            if class_type == "KSampler":
                # Expose KSampler parameters if they are values (not links)
                if isinstance(inputs_dict.get("seed"), (int, float)):
                    exposed_inputs.append({
                        "node": node_id,
                        "port": "seed",
                        "label": f"Seed ({node_id})",
                        "type": "int",
                        "group": "Sampling"
                    })
                if isinstance(inputs_dict.get("steps"), (int, float)):
                    exposed_inputs.append({
                        "node": node_id,
                        "port": "steps",
                        "label": f"Steps ({node_id})",
                        "type": "int",
                        "group": "Sampling"
                    })
                if isinstance(inputs_dict.get("cfg"), (int, float)):
                    exposed_inputs.append({
                        "node": node_id,
                        "port": "cfg",
                        "label": f"CFG ({node_id})",
                        "type": "float",
                        "group": "Sampling"
                    })
                if isinstance(inputs_dict.get("sampler_name"), str):
                    exposed_inputs.append({
                        "node": node_id,
                        "port": "sampler_name",
                        "label": f"Sampler ({node_id})",
                        "type": "enum",
                        "options_source": "comfy:samplers",
                        "group": "Sampling"
                    })
                if isinstance(inputs_dict.get("scheduler"), str):
                    exposed_inputs.append({
                        "node": node_id,
                        "port": "scheduler",
                        "label": f"Scheduler ({node_id})",
                        "type": "enum",
                        "options_source": "comfy:schedulers",
                        "group": "Sampling"
                    })
                if isinstance(inputs_dict.get("denoise"), (int, float)):
                    exposed_inputs.append({
                        "node": node_id,
                        "port": "denoise",
                        "label": f"Denoise ({node_id})",
                        "type": "float",
                        "group": "Sampling"
                    })

            elif class_type == "CheckpointLoaderSimple":
                if isinstance(inputs_dict.get("ckpt_name"), str):
                    exposed_inputs.append({
                        "node": node_id,
                        "port": "ckpt_name",
                        "label": f"Checkpoint ({node_id})",
                        "type": "enum",
                        "options_source": "comfy:checkpoints",
                        "group": "Model"
                    })

            elif class_type == "LoraLoader":
                if isinstance(inputs_dict.get("lora_name"), str):
                    exposed_inputs.append({
                        "node": node_id,
                        "port": "lora_name",
                        "label": f"Lora ({node_id})",
                        "type": "enum",
                        "options_source": "comfy:loras",
                        "group": "Model"
                    })
                if isinstance(inputs_dict.get("strength_model"), (int, float)):
                    exposed_inputs.append({
                        "node": node_id,
                        "port": "strength_model",
                        "label": f"Strength Model ({node_id})",
                        "type": "float",
                        "group": "Model"
                    })
                if isinstance(inputs_dict.get("strength_clip"), (int, float)):
                    exposed_inputs.append({
                        "node": node_id,
                        "port": "strength_clip",
                        "label": f"Strength Clip ({node_id})",
                        "type": "float",
                        "group": "Model"
                    })

            elif class_type == "embeddr.LoRAStack":
                self._append_lora_stack_inputs(
                    exposed_inputs,
                    node_id=node_id,
                    title=title,
                    indices=self._infer_lora_stack_indices(inputs_dict=inputs_dict),
                )

            elif class_type == "EmptyLatentImage":
                if isinstance(inputs_dict.get("width"), (int, float)):
                    exposed_inputs.append({
                        "node": node_id,
                        "port": "width",
                        "label": f"Width ({node_id})",
                        "type": "int",
                        "group": "Dimensions"
                    })
                if isinstance(inputs_dict.get("height"), (int, float)):
                    exposed_inputs.append({
                        "node": node_id,
                        "port": "height",
                        "label": f"Height ({node_id})",
                        "type": "int",
                        "group": "Dimensions"
                    })
                if isinstance(inputs_dict.get("batch_size"), (int, float)):
                    exposed_inputs.append({
                        "node": node_id,
                        "port": "batch_size",
                        "label": f"Batch Size ({node_id})",
                        "type": "int",
                        "group": "Dimensions"
                    })

            elif class_type == "CLIPTextEncode":
                if isinstance(inputs_dict.get("text"), str):
                    exposed_inputs.append({
                        "node": node_id,
                        "port": "text",
                        "label": f"Prompt ({node_id})",
                        "type": "string",
                        "multiline": True,
                        "group": "Prompts"
                    })

            elif class_type == "LoadImage":
                # Only expose if it's a value (filename)
                if isinstance(inputs_dict.get("image"), str):
                    exposed_inputs.append({
                        "node": node_id,
                        "port": "image",
                        "label": f"Input Image ({node_id})",
                        "type": "artifact_refs",
                        "accepts": ["image/*"]
                    })

        # --- Generic Pass: Detect Potential Inputs (API Format) ---
        for node_id, node in graph.items():
            class_type = node.get("class_type")
            _meta = node.get("_meta", {})
            title = _meta.get("title", f"{class_type} {node_id}")

            if class_type.startswith("embeddr.") or class_type in [
                "PrimitiveNode",
                "PrimitiveStringMultiline",
                "PrimitiveInt",
                "PrimitiveFloat",
                "PrimitiveBoolean",
                "Note",
                "MarkdownNote",
            ]:
                continue

            node_def = self.object_info.get(
                class_type) if self.object_info else None
            inputs_dict = node.get("inputs", {})

            if node_def:
                input_def = node_def.get("input", {}).get("required", {})
                current_ports = {inp["port"] for inp in exposed_inputs if str(
                    inp.get("node")) == node_id}

                # Check inputs that are VALUES (not links)
                for name, val in inputs_dict.items():
                    # If it's a list with matching structure for a link, skip it.
                    # Comfy API links are [node_id, slot_idx]
                    if isinstance(val, list) and len(val) == 2:
                        continue

                    if name in current_ports:
                        continue

                    if name in input_def:
                        config = input_def[name]
                        type_code = config[0]

                        target_type = "string"
                        options = None
                        if isinstance(type_code, list):
                            target_type = "enum"
                            options = type_code
                        elif type_code == "INT":
                            target_type = "int"
                        elif type_code == "FLOAT":
                            target_type = "float"
                        elif type_code == "BOOLEAN":
                            target_type = "boolean"
                        elif type_code == "STRING":
                            target_type = "string"
                        else:
                            continue
                        # For API format, we might have actual values to infer default from?
                        # val is the default

                        # Match editor parser: booleans/enums visible by
                        # default, numeric/text still advanced (opt-in).
                        default_exposure = 1 if target_type in ("boolean", "enum") else 0
                        group = "Toggles" if target_type == "boolean" else (
                            "Choices" if target_type == "enum" else "Advanced"
                        )
                        exposed_inputs.append({
                            "node": node_id,
                            "port": name,
                            "label": f"{name} ({node_id})",
                            "type": target_type,
                            "default": val,
                            "options_source": list(options) if target_type == "enum" else None,
                            "exposure": default_exposure,
                            "group": group,
                        })

        return {
            "exposed_inputs": self._finalize_exposed_inputs(
                exposed_inputs,
                node_meta_by_id=node_meta_by_id,
            ),
            "exposed_outputs": exposed_outputs
        }

    def _parse_editor_format(self, graph: Dict[str, Any]) -> Dict[str, Any]:
        """
        Parses the 'editor' format (with nodes, links, groups).
        This is richer and allows us to see 'widgets_values' and 'inputs'.
        """
        exposed_inputs = []
        exposed_outputs = []

        nodes = graph.get("nodes", [])
        node_meta_by_id = {
            str(node.get("id")): {
                "title": str(node.get("title") or node.get("type") or ""),
                "class_type": str(node.get("type") or ""),
            }
            for node in nodes
            if isinstance(node, dict) and node.get("id") is not None
        }

        for node in nodes:
            node_id = str(node.get("id"))
            class_type = node.get("type")
            title = node.get("title", class_type)

            # --- Special Embeddr Nodes ---
            if class_type == "EmbeddrLoadImage" or class_type == "LoadImage":
                # For standard LoadImage, we can force it to be an artifact input
                exposed_inputs.append({
                    "node": node_id,
                    "port": "image",
                    "label": title,
                    "type": "image",  # Use 'image' for picker support
                    "accepts": ["image/*"]
                })

            elif class_type == "EmbeddrSaveImage":
                exposed_outputs.append({
                    "node": node_id,
                    "port": "image",
                    "label": title,
                    "type": "artifact_refs"
                })

# --- Explicit Embeddr/Extension Nodes (Editor Format) ---
            # These often have specific titles or types

            if class_type in ["embeddr.LoadArtifact", "EmbeddrLoadArtifact"]:
                # Find input widget values
                # Looking at Anything2Real_Workflow.json for Node 3
                # widgets_values: ["b3ee...", true, "search"]
                # properties: "Node name for S&R": "embeddr.LoadArtifact"

                # We need to expose the "artifact_id" input
                # It is likely the first widget.
                exposed_inputs.append({
                    "node": node_id,
                    "port": "artifact_id",
                    "label": title,
                    "type": "artifact_refs",
                    "accepts": ["image/*"],  # Generic fallback
                })

            elif class_type in ["embeddr.UploadArtifact", "EmbeddrUploadArtifact"]:
                exposed_outputs.append({
                    "node": node_id,
                    "port": "artifact_ids",  # The output socket
                    "label": title,
                    "type": "artifact_refs"
                })

                # Always expose collection_ids for UploadArtifact
                exposed_inputs.append({
                    "node": node_id,
                    "port": "collection_ids",
                    "label": "Collection",
                    "type": "collection_id",
                    "group": "Upload"
                })
            # --- Heuristics for Standard Nodes in Editor Format ---
            if class_type == "KSampler":
                # KSampler in Editor format
                # We can try to expose Seed/Steps/CFG
                exposed_inputs.append({
                    "node": node_id,
                    "port": "seed",  # API key
                    "label": f"Seed ({node_id})",
                    "type": "int",
                    "group": "Sampling"
                })
                exposed_inputs.append({
                    "node": node_id,
                    "port": "steps",
                    "label": f"Steps ({node_id})",
                    "type": "int",
                    "group": "Sampling"
                })
                exposed_inputs.append({
                    "node": node_id,
                    "port": "sampler_name",
                    "label": f"Sampler ({node_id})",
                    "type": "enum",
                    "options_source": "comfy:samplers",
                    "group": "Sampling"
                })
                exposed_inputs.append({
                    "node": node_id,
                    "port": "scheduler",
                    "label": f"Scheduler ({node_id})",
                    "type": "enum",
                    "options_source": "comfy:schedulers",
                    "group": "Sampling"
                })

            elif class_type == "CheckpointLoaderSimple":
                exposed_inputs.append({
                    "node": node_id,
                    "port": "ckpt_name",
                    "label": f"Checkpoint ({node_id})",
                    "type": "enum",
                    "options_source": "comfy:checkpoints",
                    "group": "Model"
                })

            elif class_type == "LoraLoader":
                exposed_inputs.append({
                    "node": node_id,
                    "port": "lora_name",
                    "label": f"Lora ({node_id})",
                    "type": "enum",
                    "options_source": "comfy:loras",
                    "group": "Model"
                })

            elif class_type == "embeddr.LoRAStack":
                self._append_lora_stack_inputs(
                    exposed_inputs,
                    node_id=node_id,
                    title=title,
                    indices=self._infer_lora_stack_indices(
                        widgets_values=node.get("widgets_values", []),
                    ),
                )

            # --- Converted Inputs (Widget -> Input) ---
            # In ComfyUI editor, if a widget is converted to input, it appears in `inputs` array
            # rather than `widgets_values`.
            # We can expose these automatically.

            # Check inputs array
            if "inputs" in node:
                for inp in node["inputs"]:
                    # If it has a link, it's connected internally.
                    # If link is None, it might be waiting for connection, or intended to be exposed?
                    # actually, we want to know if it's "exposed" via OUR system
                    # which usually means "Defined in Metadata".
                    pass

            # --- Primitives ---
            if class_type in ["PrimitiveNode", "PrimitiveStringMultiline", "PrimitiveInt", "PrimitiveFloat"]:
                # Expose Primitives as inputs
                # Default to expose, UI can hide.
                # Widget Value is usually at index 0
                widget_val = ""
                widgets_values = node.get("widgets_values", [])
                if widgets_values:
                    widget_val = widgets_values[0]

                # Determine Type
                ptype = "string"
                if class_type == "PrimitiveInt":
                    ptype = "int"
                elif class_type == "PrimitiveFloat":
                    ptype = "float"
                elif class_type == "PrimitiveStringMultiline":
                    ptype = "string_multiline"

                # Check link to better label?
                # For now just use Title which user sets in UI often.
                exposed_inputs.append({
                    "node": node_id,
                    "port": "value",  # Primitives usually just hav 'value' or map to widget
                    "label": title,
                    "type": ptype,
                    "default": widget_val,
                    "group": "Primitives",
                    "exposure": 1  # Default UI
                })

        # --- Generic Pass: Detect Potential Inputs (Editor Format) ---
        for node in nodes:
            node_id = str(node.get("id"))
            class_type = node.get("type")
            title = node.get("title", class_type)

            # Gather linked inputs to avoid exposing them
            linked_inputs = set()
            if "inputs" in node:
                for link_info in node["inputs"]:
                    if link_info.get("link") is not None:
                        linked_inputs.add(link_info.get("name"))

            # Skip handled types
            if class_type.startswith("embeddr.") or class_type in ["PrimitiveNode", "PrimitiveStringMultiline", "PrimitiveInt", "PrimitiveFloat"]:
                continue

            # Check standard object info
            node_def = self.object_info.get(
                class_type) if self.object_info else None
            if node_def:
                input_def = node_def.get("input", {}).get("required", {})
                current_ports = {inp["port"] for inp in exposed_inputs if str(
                    inp.get("node")) == node_id}

                for name, config in input_def.items():
                    if name in linked_inputs:
                        continue
                    if name not in current_ports:
                        type_code = config[0]
                        target_type = "string"
                        options = None
                        if isinstance(type_code, list):
                            target_type = "enum"
                            options = type_code
                        elif type_code == "INT":
                            target_type = "int"
                        elif type_code == "FLOAT":
                            target_type = "float"
                        elif type_code == "BOOLEAN":
                            target_type = "boolean"
                        elif type_code == "STRING":
                            target_type = "string"
                        else:
                            continue

                        # Default booleans and enums to visible (exposure=1) so
                        # switch/toggle nodes surface in the inspector and Zen
                        # runner without a manual trip through the inspector.
                        # Numeric/text widgets stay Advanced (exposure=0) to
                        # avoid cluttering the default UI — users opt them in.
                        default_exposure = 1 if target_type in ("boolean", "enum") else 0
                        group = "Toggles" if target_type == "boolean" else (
                            "Choices" if target_type == "enum" else "Advanced"
                        )
                        exposed_inputs.append({
                            "node": node_id,
                            "port": name,
                            "label": f"{name} ({node_id})",
                            "type": target_type,
                            "options_source": list(options) if target_type == "enum" else None,
                            "exposure": default_exposure,
                            "group": group,
                        })

        return {
            "exposed_inputs": self._finalize_exposed_inputs(
                exposed_inputs,
                node_meta_by_id=node_meta_by_id,
            ),
            "exposed_outputs": exposed_outputs
        }

    def determine_input_type(self, class_type: str, input_name: str) -> str:
        # Use self.object_info to lookup
        if not self.object_info:
            return "string"

        node_def = self.object_info.get(class_type)
        if not node_def:
            return "string"

        # Check required/optional inputs
        input_conf = node_def.get("input", {}).get("required", {})
        config = input_conf.get(input_name)
        if config:
            type_def = config[0]
            if isinstance(type_def, list):
                return "enum"  # Dropdown
            if type_def == "INT":
                return "int"
            if type_def == "FLOAT":
                return "float"
            if type_def == "STRING":
                return "string"
            if type_def == "IMAGE":
                return "image"
            if type_def == "LATENT":
                return "latent"

        return "string"
