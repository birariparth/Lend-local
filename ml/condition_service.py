import io, os, torch
from fastapi import FastAPI, UploadFile, File
from PIL import Image
from transformers import CLIPModel, CLIPProcessor

app = FastAPI()
model = CLIPModel.from_pretrained("openai/clip-vit-base-patch32").eval()
processor = CLIPProcessor.from_pretrained("openai/clip-vit-base-patch32")

levels = ["none", "minor", "moderate", "severe"]
prompts = [
    ["a photo of a new, clean object in perfect condition",
     "a photo of an intact object with no scratches, dents or rust",
     "a photo of a well-kept object that looks undamaged"],
    ["a photo of an object with a few light scratches",
     "a photo of an object with slight surface wear",
     "a photo of an object with small scuffs"],
    ["a photo of an object with clearly visible scratches or dents",
     "a photo of a worn object with noticeable damage",
     "a photo of an object with a cracked or chipped surface"],
    ["a photo of a badly damaged object with deep cracks",
     "a photo of a broken, rusted object",
     "a photo of an object with heavy structural damage"],
]

def image_features(img):
    px = processor(images=img, return_tensors="pt")["pixel_values"]
    with torch.no_grad():
        f = model.visual_projection(model.vision_model(pixel_values=px).pooler_output)
    return f / f.norm(dim=-1, keepdim=True)

def text_features(texts):
    tok = processor(text=texts, return_tensors="pt", padding=True)
    with torch.no_grad():
        t = model.text_projection(model.text_model(
            input_ids=tok["input_ids"], attention_mask=tok["attention_mask"]).pooler_output)
    return t / t.norm(dim=-1, keepdim=True)

txt = torch.stack([text_features(p).mean(dim=0) for p in prompts])
txt = txt / txt.norm(dim=-1, keepdim=True)
center = torch.load("center.pt") if os.path.exists("center.pt") else torch.zeros(len(levels))

@app.post("/assess")
async def assess(file: UploadFile = File(...)):
    img = Image.open(io.BytesIO(await file.read())).convert("RGB")
    s = (image_features(img) @ txt.T)[0] - center
    probs = torch.softmax(s * 100, dim=0)
    i = int(probs.argmax())
    return {"level": levels[i],
            "confidence": round(float(probs[i]) * 100, 1),
            "scores": {l: round(float(p) * 100, 1) for l, p in zip(levels, probs)}}