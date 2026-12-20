from pathlib import Path

import schemathesis
from hypothesis import strategies as st

fixture = Path(__file__).resolve().parents[1] / "bruno" / "6 Privacy" / "sample.pdf"
schemathesis.openapi.media_type("application/pdf", st.just(fixture.read_bytes()))
