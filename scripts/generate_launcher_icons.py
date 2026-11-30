"""Generate Android icons from the WUBRG SVG."""

from pathlib import Path
from xml.etree import ElementTree as ET

from PIL import Image, ImageDraw


ROOT = Path(__file__).resolve().parents[1]
RES = ROOT / "android/app/src/main/res"
SIZES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
SCALE = 4
ANDROID = "http://schemas.android.com/apk/res/android"

svg = ET.parse(ROOT / "public/favicon.svg").getroot()
left, top, width, height = map(float, svg.attrib["viewBox"].split())
segments = [node.attrib for node in svg.findall("{http://www.w3.org/2000/svg}polygon")]

ET.register_namespace("android", ANDROID)


def android_element(parent, tag, **attrs):
    attributes = {f"{{{ANDROID}}}{key}": value for key, value in attrs.items()}
    return ET.SubElement(parent, tag, attributes) if parent is not None else ET.Element(tag, attributes)


vector = android_element(None, "vector", width="108dp", height="108dp", viewportWidth="100", viewportHeight="100")
group = android_element(vector, "group", pivotX="50", pivotY="50", scaleX=".63", scaleY=".63")
for segment in segments:
    attrs = {"fillColor": segment["fill"], "pathData": "M" + " L".join(segment["points"].split()) + " Z"}
    if "stroke" in segment:
        attrs.update(strokeColor=segment["stroke"], strokeWidth=segment["stroke-width"])
    android_element(group, "path", **attrs)
ET.indent(vector)
ET.ElementTree(vector).write(RES / "drawable/wubrg_mark.xml", encoding="utf-8", xml_declaration=True)

for density, size in SIZES.items():
    canvas = size * SCALE
    mark_size = canvas * .86
    inset = (canvas - mark_size) / 2
    image = Image.new("RGBA", (canvas, canvas))
    draw = ImageDraw.Draw(image)
    for segment in segments:
        vertices = [tuple(map(float, point.split(","))) for point in segment["points"].split()]
        points = [(inset + (x - left) * mark_size / width, inset + (y - top) * mark_size / height) for x, y in vertices]
        draw.polygon(points, fill=segment["fill"])
        if "stroke" in segment:
            stroke = max(1, round(float(segment["stroke-width"]) * mark_size / width))
            draw.line([*points, points[0]], fill=segment["stroke"], width=stroke, joint="curve")
    icon = image.resize((size, size), Image.Resampling.LANCZOS)
    for filename in ("ic_launcher.png", "ic_launcher_round.png"):
        icon.save(RES / f"mipmap-{density}" / filename)
