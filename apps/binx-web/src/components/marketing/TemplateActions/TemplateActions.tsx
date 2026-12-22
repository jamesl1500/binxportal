/**
 * TemplateActions.tsx
 *
 * Copy or download a template straight from the page: "Copy" keeps the
 * headings and lists when pasted into Google Docs or Word, and the download
 * is an HTML document Word opens.
 *
 * @module apps/binx-web/src/components/marketing/TemplateActions/TemplateActions.tsx
 */
"use client";

import { useState } from "react";
import { Copy, Download } from "lucide-react";

import styles from "@/app/(marketing)/marketing.module.scss";

interface TemplateActionsProps {
  /** id of the element holding the template. */
  target: string;
  fileName: string;
}

const TemplateActions = ({ target, fileName }: TemplateActionsProps) => {
  const [status, setStatus] = useState("");

  /** The template's markup without the page's class names. */
  const read = () => {
    const copy = document.getElementById(target)!.cloneNode(true) as HTMLElement;
    copy.querySelectorAll("*").forEach((node) => node.removeAttribute("class"));
    return { html: copy.innerHTML, text: document.getElementById(target)!.innerText };
  };

  const copy = async () => {
    const { html, text } = read();
    try {
      if (typeof ClipboardItem === "undefined") await navigator.clipboard.writeText(text);
      else
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([html], { type: "text/html" }),
            "text/plain": new Blob([text], { type: "text/plain" }),
          }),
        ]);
      setStatus("Copied. Paste it into Google Docs, Word or an email.");
    } catch {
      setStatus("Your browser blocked copying. Use the download instead.");
    }
  };

  const download = () => {
    const page = `<html><head><meta charset="utf-8"></head><body>${read().html}</body></html>`;
    const url = URL.createObjectURL(new Blob(["\ufeff", page], { type: "application/msword" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${fileName}.doc`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus("Downloaded. It opens in Word, Pages and Google Docs.");
  };

  return (
    <>
      <div className={`${styles.btnRow} ${styles.heroActions}`}>
        <button type="button" className={styles.btnPrimary} onClick={() => void copy()}>
          <Copy aria-hidden="true" /> Copy template
        </button>
        <button type="button" className={styles.btnGhost} onClick={download}>
          <Download aria-hidden="true" /> Download for Word
        </button>
      </div>
      <p className={styles.heroNote} role="status">
        {status || "Free to use and change. No email needed."}
      </p>
    </>
  );
};

export default TemplateActions;
