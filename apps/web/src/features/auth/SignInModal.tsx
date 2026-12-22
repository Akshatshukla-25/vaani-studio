import { useNavigate } from "react-router-dom";
import { ModalDrawer } from "@vaani/ui";
import { SignInPanel } from "./SignInPanel";

export interface SignInModalProps {
  open: boolean;
  onClose: () => void;
  returnTo?: string;
}

export function SignInModal({
  open,
  onClose,
  returnTo = "/studio",
}: SignInModalProps) {
  const navigate = useNavigate();

  return (
    <ModalDrawer
      open={open}
      onClose={onClose}
      indexTag="VAANI AUTHENTICATION"
      title="Sign in to Vaani Studio"
      subtitle="Access project workspaces, voice casts, synthesis history, and Model Lab."
      variant="modal"
      size="md"
    >
      <SignInPanel
        returnTo={returnTo}
        onAuthenticated={(destination) => {
          onClose();
          navigate(destination);
        }}
      />
    </ModalDrawer>
  );
}
