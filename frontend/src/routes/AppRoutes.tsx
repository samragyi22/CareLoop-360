import { Navigate, Route, Routes } from 'react-router-dom';
import { AdminAuditLogs } from '../admin/AdminAuditLogs';
import { AdminClinics } from '../admin/AdminClinics';
import { AdminEscalations } from '../admin/AdminEscalations';
import { AdminHome } from '../admin/AdminHome';
import { AdminUsers } from '../admin/AdminUsers';
import { ClinicAppointments } from '../clinic/ClinicAppointments';
import { ClinicAvailability } from '../clinic/ClinicAvailability';
import { ClinicDoctors } from '../clinic/ClinicDoctors';
import { ClinicCalls } from '../clinic/ClinicCalls';
import { ClinicHome } from '../clinic/ClinicHome';
import { ClinicPatientChart } from '../clinic/ClinicPatientChart';
import { ClinicPatients } from '../clinic/ClinicPatients';
import { ClinicQueue } from '../clinic/ClinicQueue';
import { ClinicServices } from '../clinic/ClinicServices';
import { LandingView } from '../components/LandingView';
import { LoginView } from '../components/LoginView';
import { RegisterView } from '../components/RegisterView';
import { UnauthorizedView } from '../components/UnauthorizedView';
import { AdminLayout } from '../layouts/AdminLayout';
import { ClinicLayout } from '../layouts/ClinicLayout';
import { PatientLayout } from '../layouts/PatientLayout';
import { PatientAppointments } from '../patient/PatientAppointments';
import { PatientBook } from '../patient/PatientBook';
import { PatientHome } from '../patient/PatientHome';
import { PatientMessages } from '../patient/PatientMessages';
import { PatientProfile } from '../patient/PatientProfile';
import { ProtectedRoute } from './ProtectedRoute';

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LandingView />} />
      <Route path="/login" element={<LoginView />} />
      <Route path="/register" element={<RegisterView />} />
      <Route path="/unauthorized" element={<UnauthorizedView />} />

      {/* Patient Dashboard */}
      <Route element={<ProtectedRoute allowedRoles={['PATIENT']} />}>
        <Route path="/patient" element={<PatientLayout />}>
          <Route index element={<PatientHome />} />
          <Route path="book" element={<PatientBook />} />
          <Route path="appointments" element={<PatientAppointments />} />
          <Route path="messages" element={<PatientMessages />} />
          <Route path="profile" element={<PatientProfile />} />
        </Route>
      </Route>

      {/* Clinic Dashboard */}
      <Route element={<ProtectedRoute allowedRoles={['CLINIC_STAFF']} />}>
        <Route path="/clinic" element={<ClinicLayout />}>
          <Route index element={<ClinicHome />} />
          <Route path="appointments" element={<ClinicAppointments />} />
          <Route path="doctors" element={<ClinicDoctors />} />
          <Route path="services" element={<ClinicServices />} />
          <Route path="availability" element={<ClinicAvailability />} />
          <Route path="patients" element={<ClinicPatients />} />
          <Route path="patients/:patientId" element={<ClinicPatientChart />} />
          <Route path="queue" element={<ClinicQueue />} />
          <Route path="calls" element={<ClinicCalls />} />
          <Route path="escalations" element={<Navigate to="/clinic/queue" replace />} />
        </Route>
      </Route>

      {/* Admin Dashboard */}
      <Route element={<ProtectedRoute allowedRoles={['ADMIN']} />}>
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<AdminHome />} />
          <Route path="clinics" element={<AdminClinics />} />
          <Route path="users" element={<AdminUsers />} />
          <Route path="escalations" element={<AdminEscalations />} />
          <Route path="audit-logs" element={<AdminAuditLogs />} />
        </Route>
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
