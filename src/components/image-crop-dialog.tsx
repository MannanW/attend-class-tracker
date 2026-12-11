import type { PointerEvent as ReactPointerEvent, ReactElement } from "react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ImageCrop } from "@/lib/image-utils";

type Point = { readonly x: number; readonly y: number };
type Selection = Point & { readonly width: number; readonly height: number };

export function ImageCropDialog(props: {
  readonly file: File;
  readonly onCancel: () => void;
  readonly onConfirm: (crop: ImageCrop | undefined) => void;
}): ReactElement {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const startRef = useRef<Point | null>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(props.file);
    const loaded = new Image();
    const onLoad = (): void => {
      const canvas = canvasRef.current;
      if (canvas === null) { return; }
      const scale = Math.min(1, 800 / loaded.naturalWidth);
      canvas.width = Math.round(loaded.naturalWidth * scale);
      canvas.height = Math.round(loaded.naturalHeight * scale);
      setImage(loaded);
    };
    const onError = (): void => { setError("Could not load this image."); };
    loaded.addEventListener("load", onLoad);
    loaded.addEventListener("error", onError);
    loaded.src = url;
    return () => {
      loaded.removeEventListener("load", onLoad);
      loaded.removeEventListener("error", onError);
      URL.revokeObjectURL(url);
    };
  }, [props.file]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (canvas === null || context === null || context === undefined || image === null) { return; }
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (selection === null || selection.width < 2 || selection.height < 2) { return; }
    context.fillStyle = "rgba(0, 0, 0, 0.55)";
    context.fillRect(0, 0, canvas.width, selection.y);
    context.fillRect(0, selection.y, selection.x, selection.height);
    context.fillRect(selection.x + selection.width, selection.y, canvas.width - selection.x - selection.width, selection.height);
    context.fillRect(0, selection.y + selection.height, canvas.width, canvas.height - selection.y - selection.height);
    context.strokeStyle = "#38bdf8";
    context.lineWidth = 2;
    context.strokeRect(selection.x, selection.y, selection.width, selection.height);
  }, [image, selection]);

  const pointFromEvent = (event: ReactPointerEvent<HTMLCanvasElement>): Point => {
    const canvas = event.currentTarget;
    const bounds = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(canvas.width, (event.clientX - bounds.left) * canvas.width / bounds.width)),
      y: Math.max(0, Math.min(canvas.height, (event.clientY - bounds.top) * canvas.height / bounds.height)),
    };
  };

  const updateSelection = (end: Point): void => {
    const start = startRef.current;
    if (start === null) { return; }
    setSelection({
      x: Math.min(start.x, end.x),
      y: Math.min(start.y, end.y),
      width: Math.abs(end.x - start.x),
      height: Math.abs(end.y - start.y),
    });
  };

  const confirm = (fullImage: boolean): void => {
    const canvas = canvasRef.current;
    if (canvas === null || image === null) { return; }
    if (!fullImage && (selection === null || selection.width < 5 || selection.height < 5)) {
      setError("Drag across the timetable to select a crop, or use the full image.");
      return;
    }
    const scaleX = image.naturalWidth / canvas.width;
    const scaleY = image.naturalHeight / canvas.height;
    const x = selection === null ? 0 : Math.floor(selection.x * scaleX);
    const y = selection === null ? 0 : Math.floor(selection.y * scaleY);
    props.onConfirm(fullImage || selection === null ? undefined : {
      x,
      y,
      width: Math.min(image.naturalWidth - x, Math.ceil(selection.width * scaleX)),
      height: Math.min(image.naturalHeight - y, Math.ceil(selection.height * scaleY)),
    });
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) { props.onCancel(); } }}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto border-border bg-card">
        <DialogHeader>
          <DialogTitle>Crop timetable screenshot</DialogTitle>
          <DialogDescription>Drag across the timetable to crop it, or continue with the full image.</DialogDescription>
        </DialogHeader>
        <canvas
          ref={canvasRef}
          className="max-h-[55vh] w-full touch-none rounded-md border border-border object-contain"
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            const point = pointFromEvent(event);
            startRef.current = point;
            setSelection({ ...point, width: 0, height: 0 });
            setError(null);
          }}
          onPointerMove={(event) => {
            if (startRef.current !== null) { updateSelection(pointFromEvent(event)); }
          }}
          onPointerUp={(event) => {
            updateSelection(pointFromEvent(event));
            startRef.current = null;
          }}
          onPointerCancel={() => { startRef.current = null; }}
        />
        {error === null ? null : <p className="text-xs text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onCancel}>Cancel</Button>
          <Button type="button" variant="outline" disabled={image === null} onClick={() => { confirm(true); }}>Use full image</Button>
          <Button type="button" disabled={image === null} onClick={() => { confirm(false); }}>Parse selection</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
