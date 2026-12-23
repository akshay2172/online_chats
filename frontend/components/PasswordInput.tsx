import { useState, type InputHTMLAttributes } from 'react';
import { Eye, EyeOff } from 'lucide-react';

type PasswordInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
    showLabel?: string;
    hideLabel?: string;
};

export default function PasswordInput({
    className = '',
    showLabel = 'Show password',
    hideLabel = 'Hide password',
    ...inputProps
}: PasswordInputProps) {
    const [visible, setVisible] = useState(false);
    const Icon = visible ? EyeOff : Eye;

    return (
        <div className="relative w-full min-w-0">
            <input {...inputProps} type={visible ? 'text' : 'password'} className={`${className} !pr-12`} />
            <button
                type="button"
                aria-label={visible ? hideLabel : showLabel}
                aria-pressed={visible}
                onClick={() => setVisible(value => !value)}
                className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-md text-gray-400 hover:text-gray-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0"
            >
                <Icon size={18} aria-hidden="true" />
            </button>
        </div>
    );
}
