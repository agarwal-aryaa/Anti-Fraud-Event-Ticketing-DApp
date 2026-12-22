import { Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export function Protected({ roles, children }) {
  const { user, loading } = useAuth();
  if (loading) return <Loading />;
  if (!user) return <Navigate to="/login" replace />;
  if (roles && !roles.includes(user.role)) return <div className="page"><div className="empty"><h2>Not available for your role</h2><p>This area is for {roles.join(" / ")} accounts.</p></div></div>;
  return children;
}
export const Loading = ({ text = "Loading…" }) => <div className="loading"><span className="spinner" />{text}</div>;
export const ErrorBox = ({ error }) => (error ? <div className="alert" role="alert">{error}</div> : null);
export const Empty = ({ title, children }) => <div className="empty"><h3>{title}</h3>{children && <p className="muted">{children}</p>}</div>;
export const Progress = ({ value, max, label }) => (
  <div className="progress" aria-label={label}><i style={{ width: `${max ? Math.min(100, (value / max) * 100) : 0}%` }} /></div>
);
