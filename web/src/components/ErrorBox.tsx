import { Link } from 'react-router-dom';
import { isNative } from '../api';
import { listOffline } from '../offline';

export default function ErrorBox({ message }: { message: string }) {
  return (
    <div className="page-msg">
      <p>{message}</p>
      <div className="hero-actions center">
        <button className="btn secondary" onClick={() => window.location.reload()}>Riprova</button>
        {isNative && listOffline().length > 0 && <Link className="btn primary" to="/offline">Vai ai video scaricati</Link>}
      </div>
    </div>
  );
}
