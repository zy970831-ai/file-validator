import io
import math
from typing import Any

import pandas as pd
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

app = FastAPI(title="File Validator")
app.mount("/static", StaticFiles(directory="static"), name="static")


@app.get("/")
def index():
    return FileResponse("static/index.html")


def _normalize(value: Any) -> Any:
    """Convert NaN / NaT to None so JSON serialization works."""
    if value is None:
        return None
    try:
        if math.isnan(float(value)):  # type: ignore[arg-type]
            return None
    except (TypeError, ValueError):
        pass
    return value


def _read_excel(file_bytes: bytes) -> dict[str, pd.DataFrame]:
    buf = io.BytesIO(file_bytes)
    xl = pd.ExcelFile(buf)
    return {sheet: xl.parse(sheet, header=None) for sheet in xl.sheet_names}


@app.post("/compare")
async def compare(file_a: UploadFile = File(...), file_b: UploadFile = File(...)):
    if not file_a.filename.endswith((".xlsx", ".xls", ".xlsm")):
        raise HTTPException(400, "file_a must be an Excel file")
    if not file_b.filename.endswith((".xlsx", ".xls", ".xlsm")):
        raise HTTPException(400, "file_b must be an Excel file")

    bytes_a = await file_a.read()
    bytes_b = await file_b.read()

    sheets_a = _read_excel(bytes_a)
    sheets_b = _read_excel(bytes_b)

    all_sheets = sorted(set(sheets_a) | set(sheets_b))
    result: dict[str, Any] = {"sheets": {}}

    total_cells = total_match = total_diff = total_missing = 0

    for sheet in all_sheets:
        in_a = sheet in sheets_a
        in_b = sheet in sheets_b

        if not in_a or not in_b:
            result["sheets"][sheet] = {
                "status": "missing",
                "in_a": in_a,
                "in_b": in_b,
                "cells": [],
                "summary": {"total": 0, "match": 0, "diff": 0, "missing": 0},
            }
            continue

        df_a = sheets_a[sheet]
        df_b = sheets_b[sheet]

        rows = max(len(df_a), len(df_b))
        cols = max(len(df_a.columns) if not df_a.empty else 0,
                   len(df_b.columns) if not df_b.empty else 0)

        cells = []
        s_match = s_diff = s_missing = 0

        for r in range(rows):
            for c in range(cols):
                has_a = r < len(df_a) and c < len(df_a.columns)
                has_b = r < len(df_b) and c < len(df_b.columns)

                val_a = _normalize(df_a.iat[r, c]) if has_a else None
                val_b = _normalize(df_b.iat[r, c]) if has_b else None

                if not has_a or not has_b:
                    status = "missing"
                    s_missing += 1
                elif str(val_a) == str(val_b):
                    status = "match"
                    s_match += 1
                else:
                    status = "diff"
                    s_diff += 1

                cells.append({
                    "row": r,
                    "col": c,
                    "val_a": str(val_a) if val_a is not None else "",
                    "val_b": str(val_b) if val_b is not None else "",
                    "status": status,
                })

        summary = {"total": len(cells), "match": s_match, "diff": s_diff, "missing": s_missing}
        result["sheets"][sheet] = {"status": "compared", "cells": cells, "summary": summary}

        total_cells += len(cells)
        total_match += s_match
        total_diff += s_diff
        total_missing += s_missing

    result["summary"] = {
        "total": total_cells,
        "match": total_match,
        "diff": total_diff,
        "missing": total_missing,
        "sheets_a": list(sheets_a.keys()),
        "sheets_b": list(sheets_b.keys()),
    }
    return result
