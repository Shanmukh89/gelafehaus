export interface NarrationLine {
  id: string;
  markedText: string;
  plainText: string;
}

const RAW_LINES: Array<{ id: string; text: string }> = [
  { id: 'N01', text: 'Meet Gelafehaus: QR ordering for guests, and a *live* dashboard for the kitchen.' },
  { id: 'N02', text: 'The kitchen team signs in to the admin dashboard on a *tablet*.' },
  { id: 'N03', text: 'A guest scans the QR code at *Table 7* and lands on the welcome page.' },
  { id: 'N04', text: 'One tap on Browse Menu opens the full menu, with limited-time *offers* pinned on top.' },
  { id: 'N05', text: 'Guests *swipe* between dishes, choose their options, and add to cart.' },
  { id: 'N06', text: 'The cart shows everything, ready for a quick *checkout*.' },
  { id: 'N07', text: 'Just a name and phone number, and the order is *placed*.' },
  { id: 'N08', text: 'It reaches the kitchen dashboard *instantly*, with a *sound* and a *highlight*.' },
  { id: 'N09', text: 'The chef accepts the order, and the guest sees the status update *live*.' },
  { id: 'N10', text: 'Preparing, then *Ready*.' },
  { id: 'N11', text: "Once it's served, staff marks it completed, and the guest pays at the counter, in *cash*." },
  { id: 'N12', text: "Today's *revenue* and paid orders update immediately." },
  { id: 'N13', text: 'Now an order from the *Website*, with no QR code needed.' },
  { id: 'N14', text: 'Customers browse the same menu online, and opt in to *WhatsApp* updates at checkout.' },
  { id: 'N15', text: 'They pay by *UPI*, and staff confirms the payment.' },
  { id: 'N16', text: 'This order is tagged *Website*, so the kitchen always knows where it came from.' },
  { id: 'N17', text: "The moment it's marked Ready, the customer gets a *WhatsApp* notification *automatically*." },
  { id: 'N18', text: 'They can then book a *Rapido* driver to bring it home.' },
  { id: 'N19', text: 'Back on the dashboard, the Menu Manager controls items, prices and *availability*.' },
  { id: 'N20', text: 'Items can be marked *sold out*, or removed in one tap, and restored if needed.' },
  { id: 'N21', text: 'The *Offers* page runs limited-time deals with live countdowns.' },
  { id: 'N22', text: 'Today separates *cash* and *UPI* *revenue*, so the till always balances.' },
  { id: 'N23', text: 'And *Insights* shows *revenue* and customers by day, week and month.' },
  { id: 'N24', text: 'Gelafehaus: simple for guests, *effortless* for the kitchen.' },
];

export const NARRATION_LINES: NarrationLine[] = RAW_LINES.map(l => ({
  id: l.id,
  markedText: l.text,
  plainText: l.text.replace(/\*/g, ''),
}));
