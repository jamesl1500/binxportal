/**
 * InteractiveDemo.tsx
 *
 * The /demo walkthrough, in three steps: approve a logo as the client, sign
 * the proposal, then see the studio's side of both. Everything lives in this
 * component's state; the only thing that leaves the browser is an anonymous
 * "started" and "finished" count.
 *
 * It mirrors what the product does (a decision per card, a version pinned to
 * each, a deposit invoice on signing), so keep the two in step.
 *
 * @module apps/binx-web/src/components/marketing/InteractiveDemo/InteractiveDemo.tsx
 */
"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, CircleDollarSign, FileSignature, MessageSquare } from "lucide-react";

import { recordDemoEventAction } from "@/app/(marketing)/demo/actions";
import { captureSignupSource } from "@/lib/attribution";

import styles from "./InteractiveDemo.module.scss";
import { LOGOS } from "./logos";

type Answer = { status: "approved" | "changes"; note?: string };

const STEPS = ["Review the logos", "Sign the proposal", "See the studio's side"];

const InteractiveDemo = () => {
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [asking, setAsking] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [name, setName] = useState("");
  const started = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  // Move focus to the new step's heading, but not on the first render.
  useEffect(() => {
    if (moved.current) headingRef.current?.focus();
  }, [step]);

  const start = () => {
    if (started.current) return;
    started.current = true;
    void recordDemoEventAction("started", captureSignupSource());
  };

  const goTo = (next: number) => {
    moved.current = true;
    setStep(next);
    if (next === 2) void recordDemoEventAction("finished", captureSignupSource());
  };

  const answer = (id: string, value: Answer) => {
    start();
    setAnswers((prev) => ({ ...prev, [id]: value }));
    setAsking(null);
    setNote("");
  };

  const reset = () => {
    setAnswers({});
    setName("");
    goTo(0);
  };

  const answered = LOGOS.filter((logo) => answers[logo.id]).length;
  const signer = name.trim();

  return (
    <div className={styles.demo}>
      <ol className={styles.steps}>
        {STEPS.map((label, i) => (
          <li key={label} data-state={i === step ? "current" : i < step ? "done" : "next"} aria-current={i === step ? "step" : undefined}>
            <span aria-hidden="true">{i < step ? <Check /> : i + 1}</span>
            {label}
          </li>
        ))}
      </ol>

      <div className={styles.window}>
        <p className={styles.brand}>
          <span className={styles.studio}>Studio Marlow</span>
          <span className={styles.side}>{step === 2 ? "What the studio sees" : "What the client sees"}</span>
        </p>

        {step === 0 && (
          <div className={styles.pane}>
            <h2 ref={headingRef} tabIndex={-1} className={styles.title}>
              Three directions for Fennel Bakery
            </h2>
            <p className={styles.text}>Approve the one you like. Ask for changes on any that aren&apos;t right.</p>
            <ul className={styles.logos}>
              {LOGOS.map((logo) => {
                const given = answers[logo.id];
                return (
                  <li key={logo.id} className={styles.logo} data-status={given?.status}>
                    <div className={styles.art} style={{ background: logo.background }}>
                      <logo.Art />
                    </div>
                    <div className={styles.logoFoot}>
                      <h3>{logo.name}</h3>
                      {given ? (
                        <>
                          <p className={styles.verdict}>
                            {given.status === "approved" ? "Approved" : "Changes requested"} · version 1
                          </p>
                          {given.note && <p className={styles.quote}>“{given.note}”</p>}
                        </>
                      ) : asking === logo.id ? (
                        <form
                          className={styles.form}
                          onSubmit={(event) => {
                            event.preventDefault();
                            answer(logo.id, { status: "changes", note: note.trim() || undefined });
                          }}
                        >
                          <label>
                            What should change?
                            <input
                              value={note}
                              onChange={(event) => setNote(event.target.value)}
                              maxLength={120}
                              placeholder="Could the green be warmer?"
                              autoFocus
                            />
                          </label>
                          <button type="submit" className={styles.primary}>
                            Send
                          </button>
                        </form>
                      ) : (
                        <div className={styles.actions}>
                          <button
                            type="button"
                            className={styles.primary}
                            aria-label={`Approve ${logo.name}`}
                            onClick={() => answer(logo.id, { status: "approved" })}
                          >
                            <Check aria-hidden="true" /> Approve
                          </button>
                          <button
                            type="button"
                            className={styles.secondary}
                            aria-label={`Request changes to ${logo.name}`}
                            onClick={() => {
                              start();
                              setNote("");
                              setAsking(logo.id);
                            }}
                          >
                            Changes
                          </button>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className={styles.next}>
              <p className={styles.text} role="status">
                {answered === 0 ? "Answer at least one to carry on." : `${answered} of ${LOGOS.length} answered.`}
              </p>
              <button type="button" className={styles.primary} disabled={answered === 0} onClick={() => goTo(1)}>
                Next: the proposal <ArrowRight aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className={styles.pane}>
            <h2 ref={headingRef} tabIndex={-1} className={styles.title}>
              Proposal: packaging and shopfront
            </h2>
            <p className={styles.text}>The logo is moving. Here&apos;s what the studio suggests next.</p>
            <table className={styles.lines}>
              <tbody>
                <tr>
                  <th scope="row">Packaging for six products</th>
                  <td>$3,200</td>
                </tr>
                <tr>
                  <th scope="row">Shopfront sign and window</th>
                  <td>$1,600</td>
                </tr>
                <tr>
                  <th scope="row">Total</th>
                  <td>$4,800</td>
                </tr>
                <tr>
                  <th scope="row">Deposit due on signing (30%)</th>
                  <td>$1,440</td>
                </tr>
              </tbody>
            </table>
            <form
              className={styles.sign}
              onSubmit={(event) => {
                event.preventDefault();
                if (signer) goTo(2);
              }}
            >
              <label>
                Type any name to sign
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={60}
                  placeholder="Robin Fennel"
                  autoComplete="off"
                />
              </label>
              <p className={styles.signature} aria-hidden="true">
                {signer || " "}
              </p>
              <button type="submit" className={styles.primary} disabled={!signer}>
                Sign the proposal
              </button>
            </form>
            <p className={styles.fine}>A made-up proposal. Your name stays in this browser tab.</p>
          </div>
        )}

        {step === 2 && (
          <div className={styles.pane}>
            <h2 ref={headingRef} tabIndex={-1} className={styles.title}>
              No chasing. The studio already knows.
            </h2>
            <p className={styles.text}>This is what your team would see, moments after your client answers.</p>
            <ul className={styles.feed}>
              {LOGOS.filter((logo) => answers[logo.id]).map((logo) => {
                const given = answers[logo.id];
                return (
                  <li key={logo.id}>
                    {given.status === "approved" ? <Check aria-hidden="true" /> : <MessageSquare aria-hidden="true" />}
                    <div>
                      <p>
                        {signer} {given.status === "approved" ? "approved" : "requested changes on"} {logo.name}
                      </p>
                      <p className={styles.meta}>
                        {given.note ? `“${given.note}”` : "Pinned to version 1, whatever happens to the card later"}
                      </p>
                    </div>
                  </li>
                );
              })}
              <li>
                <FileSignature aria-hidden="true" />
                <div>
                  <p>{signer} signed the proposal</p>
                  <p className={styles.meta}>Signed record saved as a PDF for both sides</p>
                </div>
              </li>
              <li>
                <CircleDollarSign aria-hidden="true" />
                <div>
                  <p>Deposit invoice for $1,440 sent</p>
                  <p className={styles.meta}>Raised by the signature, ready to pay online</p>
                </div>
              </li>
            </ul>
            <div className={styles.next}>
              <button type="button" className={styles.secondary} onClick={reset}>
                Start again
              </button>
              <Link href="/auth/signup" className={styles.primary}>
                Use it with a real client <ArrowRight aria-hidden="true" />
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default InteractiveDemo;
