import sys
from pathlib import Path

# Las pruebas importan `verificador` desde ingesta/, sin instalar el paquete.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
