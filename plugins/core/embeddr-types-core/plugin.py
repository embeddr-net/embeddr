"""Embeddr Types Core — base artifact type definitions.

Defines the root type hierarchy that all other type plugins extend:

    artifact (root)
    ├── image          — raster images (PNG, JPEG, WebP, etc.)
    ├── video          — video files (MP4, WebM, etc.)
    ├── audio          — audio files (MP3, WAV, FLAC, etc.)
    ├── text           — plain text, markdown, code
    ├── document       — structured documents (PDF, DOCX, etc.)
    ├── entity         — named entities (people, orgs, places, etc.)
    └── collection     — containers (galleries, playlists, etc.)

Plugins can extend these with subtypes like image:comfyui, entity:performer, etc.
"""
from embeddr_petal import Plugin, TypeDef


class TypesCorePlugin(Plugin):
    name = "embeddr-types-core"
    version = "1.0.0"
    description = "Base artifact type definitions"
    tags = ["types", "core"]

    types = [
        TypeDef(
            name="artifact",
            description="Root type — all artifacts inherit from this",
            capabilities=["preview", "metadata", "delete"],
        ),
        TypeDef(
            name="image",
            parent="artifact",
            description="Raster image (PNG, JPEG, WebP, GIF, etc.)",
            capabilities=["preview", "thumbnail", "embed-clip", "metadata", "delete"],
            embedding_strategy="clip",
        ),
        TypeDef(
            name="video",
            parent="artifact",
            description="Video file (MP4, WebM, MOV, etc.)",
            capabilities=["preview", "thumbnail", "playback", "metadata", "delete"],
            embedding_strategy="clip-keyframe",
        ),
        TypeDef(
            name="audio",
            parent="artifact",
            description="Audio file (MP3, WAV, FLAC, OGG, etc.)",
            capabilities=["preview", "playback", "metadata", "delete"],
            embedding_strategy="clap",
        ),
        TypeDef(
            name="text",
            parent="artifact",
            description="Plain text, markdown, or code",
            capabilities=["preview", "embed-text", "metadata", "delete", "edit"],
            embedding_strategy="text",
        ),
        TypeDef(
            name="document",
            parent="artifact",
            description="Structured document (PDF, DOCX, HTML, etc.)",
            capabilities=["preview", "thumbnail", "embed-text", "metadata", "delete"],
            embedding_strategy="text",
        ),
        TypeDef(
            name="entity",
            parent="artifact",
            description="Named entity (person, organization, place, concept)",
            capabilities=["preview", "metadata", "delete"],
            embedding_strategy="text",
        ),
        TypeDef(
            name="collection",
            parent="artifact",
            description="Container or collection of artifacts (gallery, playlist, folder)",
            capabilities=["preview", "metadata", "delete", "container"],
        ),
    ]
