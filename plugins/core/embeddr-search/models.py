# embeddr_plugins/embeddr_search/models.py
from __future__ import annotations
from typing import Optional
from uuid import UUID
from pydantic import BaseModel, Field


class SearchTextInput(BaseModel):
    query: str = Field(..., min_length=1)
    limit: int = 50
    offset: int = 0
    skip: Optional[int] = None
    type_filter: Optional[str] = Field(
        None, description="Filter results by artifact type or base type (e.g. 'image', 'video', 'document')")
    embedding_set_id: Optional[str] = None
    model_name: Optional[str] = None
    space: str = "visual"
    vector_dim: Optional[int] = None
    modality: Optional[str] = None
    preprocess: Optional[str] = None
    metric: Optional[str] = None
    scope: Optional[str] = None


class SearchSimilarInput(BaseModel):
    artifact_id: str  # String, not UUID — LLMs frequently mangle UUIDs
    limit: int = 50
    offset: int = 0
    skip: Optional[int] = None
    type_filter: Optional[str] = Field(
        None, description="Filter results by artifact type or base type (e.g. 'image', 'video')")
    embedding_set_id: Optional[str] = None
    model_name: Optional[str] = None
    space: str = "visual"
    vector_dim: Optional[int] = None
    modality: Optional[str] = None
    preprocess: Optional[str] = None
    metric: Optional[str] = None
    scope: Optional[str] = None
