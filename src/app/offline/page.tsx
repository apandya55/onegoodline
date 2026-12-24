import Link from "next/link";

export default function Offline() {
  return (
    <div className="mx-auto max-w-md px-5 pt-20">
      <h1 className="display text-[2.4rem]">You’re offline</h1>
      <p className="mt-3 text-ink-2">Essays you opened or that were in your queue are saved on this device. Head back and pick one of those.</p>
      <Link href="/" className="btn btn-primary mt-6">Back to today</Link>
    </div>
  );
}
