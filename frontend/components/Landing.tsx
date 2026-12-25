import { useEffect, useState } from 'react';
import { ArrowRight, ChevronDown, Globe2, Images, Menu, MessagesSquare, ShieldCheck, X } from 'lucide-react';
import { FAQ_ITEMS, LEGAL_LAST_UPDATED, LEGAL_PARTS } from '../utils/help-content';
import styles from '../styles/Landing.module.css';

const features = [
  { icon: Globe2, title: 'Public rooms', text: 'Meet people from around the world in live group chats.' },
  { icon: MessagesSquare, title: 'Private chats', text: 'Message a friend directly or start an invite-only room.' },
  { icon: Images, title: 'Media sharing', text: 'Send photos, GIFs, stickers and voice messages.' },
  { icon: ShieldCheck, title: 'Privacy controls', text: 'Choose who can message you, block users and report abuse.' },
];

const questions = [
  { id: 'guest', question: 'Do I need an account to chat?', answer: 'No. Choose Continue as guest, pick a username and fill in your details to join a room. Create an account if you want to sign in again with the same profile.' },
  ...FAQ_ITEMS.filter(item => ['rooms-join', 'rooms-private', 'friends-send', 'dm-who', 'dm-block'].includes(item.id)),
];

function revealPolicy(hash: string) {
  const target = document.getElementById(hash.slice(1));
  if (target instanceof HTMLDetailsElement) {
    target.open = true;
    target.scrollIntoView();
  }
}

function Brand() {
  return <a className={styles.brand} href="#home"><img src="/orbit.webp" alt="" />Orbit</a>;
}

type LandingProps = { login: () => void; signup: () => void; guest: () => void };

export default function Landing({ login, signup, guest }: LandingProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const followHash = () => revealPolicy(window.location.hash);
    followHash();
    window.addEventListener('hashchange', followHash);
    return () => window.removeEventListener('hashchange', followHash);
  }, []);

  return (
    <div id="home" className={styles.page} onClick={event => {
      // Reopen a collapsed policy even when the URL already has its hash.
      if (event.target instanceof HTMLAnchorElement) revealPolicy(event.target.hash);
    }}>
      <header className={styles.header} onKeyDown={e => { if (e.key === 'Escape') setOpen(false); }}>
        <Brand />
        <nav id="navigation" aria-label="Main" data-open={open} onClick={() => setOpen(false)}>
          <a href="#features">Features</a>
          <a href="#about">About</a>
          <a href="#faqs">FAQs</a>
          <a href="#policies">Terms &amp; Privacy</a>
        </nav>
        <button onClick={login}>Log in</button>
        <button className={styles.signup} onClick={signup}>Create account</button>
        <button className={styles.menu} aria-label="Menu" aria-expanded={open} aria-controls="navigation" onClick={() => setOpen(!open)}>
          {open ? <X /> : <Menu />}
        </button>
      </header>
      <main>
        <section className={styles.hero}>
          <div className={styles.sky} aria-hidden="true">
            <i /><i /><i />
            <img src="/orbit.webp" alt="" fetchPriority="high" />
          </div>
          <div className={styles.copy}>
            <span className={styles.live}>Real-time chat</span>
            <h1>Meet people.<br /><span>Stay in Orbit.</span></h1>
            <p>Join public rooms, chat one-on-one and share moments with friends around the world.</p>
            <div className={styles.actions}>
              <button onClick={guest}>Continue as guest <ArrowRight size={19} /></button>
              <button onClick={signup}>Create account</button>
            </div>
            <small>By continuing, you agree to our <a href="#terms">Terms</a> and <a href="#privacy">Privacy Policy</a>.</small>
          </div>
        </section>
        <section id="features" className={styles.features} aria-label="Features">
          {features.map(({ icon: Icon, title, text }) =>
            <article key={title}>
              <Icon size={28} strokeWidth={1.7} aria-hidden="true" />
              <h2>{title}</h2><p>{text}</p>
            </article>
          )}
        </section>
        <section id="about" className={styles.section}>
          <h2>About Orbit</h2>
          <p>Orbit is a place to meet new people and keep in touch with friends. Drop into the General room as a guest, or create an account and invite your friends to a room of your own.</p>
        </section>
        <section id="faqs" className={styles.section}>
          <h2>Frequently asked questions</h2>
          <div>
            {questions.map(item => (
              <details key={item.id}>
                <summary>{item.question}<ChevronDown /></summary>
                <p>{item.answer}</p>
              </details>
            ))}
          </div>
        </section>
        <section id="policies" className={styles.section}>
          <h2>Terms &amp; Privacy Policy</h2>
          <div>
            {LEGAL_PARTS.map(part => (
              <details key={part.id} id={part.id}>
                <summary>{part.title}<ChevronDown /></summary>
                <small>Last updated {LEGAL_LAST_UPDATED}</small>
                {part.sections.map(section => (
                  <div key={section.id}>
                    <h3>{section.title}</h3>
                    {section.paragraphs?.map(line => <p key={line}>{line}</p>)}
                    {section.bullets && <ul>{section.bullets.map(line => <li key={line}>{line}</li>)}</ul>}
                  </div>
                ))}
              </details>
            ))}
          </div>
        </section>
      </main>
      <footer className={styles.footer}>
        <Brand />
        {LEGAL_PARTS.map(part => <a key={part.id} href={'#' + part.id}>{part.title}</a>)}
      </footer>
    </div>
  );
}
