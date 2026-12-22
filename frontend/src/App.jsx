import { Routes, Route, Navigate } from "react-router-dom";
import Navbar from "./components/Navbar.jsx";
import { Protected } from "./components/ui.jsx";
import Login from "./pages/Login.jsx";
import Register from "./pages/Register.jsx";
import Events from "./pages/Events.jsx";
import EventDetail from "./pages/EventDetail.jsx";
import MyTickets from "./pages/MyTickets.jsx";
import Organizer from "./pages/Organizer.jsx";
import Verifier from "./pages/Verifier.jsx";
import Admin from "./pages/Admin.jsx";

export default function App() {
  return (
    <>
      <Navbar />
      <main>
        <Routes>
          <Route path="/" element={<Events />} />
          <Route path="/events/:id" element={<EventDetail />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/tickets" element={<Protected roles={["attendee", "organizer", "verifier", "admin"]}><MyTickets /></Protected>} />
          <Route path="/organizer" element={<Protected roles={["organizer"]}><Organizer /></Protected>} />
          <Route path="/verifier" element={<Protected roles={["verifier"]}><Verifier /></Protected>} />
          <Route path="/admin" element={<Protected roles={["admin"]}><Admin /></Protected>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </>
  );
}
