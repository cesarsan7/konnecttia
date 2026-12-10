"use client";

import { paymentLabel } from "@/lib/checkout";
import { Modal } from "../menu/Modal";

/** Métodos con los que se puede cobrar una cuenta de mesa. El servidor valida los que acepta el local. */
export const PAY_METHODS = ["efectivo", "tarjeta", "bizum", "transferencia"] as const;

/** Pregunta con qué se cobra una cuenta que se pidió sin método de pago. */
export function PayMethodDialog(props: {
  readonly label: string;
  readonly onPick: (method: string) => void;
  readonly onClose: () => void;
}) {
  return (
    <Modal title={`Cobrar ${props.label}`} onClose={props.onClose}>
      <p className="k-muted">¿Con qué paga el cliente?</p>
      <div className="k-segment">
        {PAY_METHODS.map((method) => (
          <button key={method} type="button" onClick={() => props.onPick(method)}>
            {paymentLabel(method)}
          </button>
        ))}
      </div>
    </Modal>
  );
}
