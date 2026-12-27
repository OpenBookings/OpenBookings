import { BRAND_LOGO_URL, BRAND_NAME } from "@openbookings/site-config"
import Image from "next/image"
import {
    Card,
    CardAction,
    CardContent,
    CardHeader,
    CardTitle,
} from "@/components/ui/card"
import { AuthCardWelcomeContext } from "./AuthFormFields"

export function SS_AuthForm({
    children,
    cardAction,
}: {
    children: React.ReactNode;
    cardAction?: React.ReactNode;
}) {
    return (
        <Card className="relative w-full max-w-sm mx-auto border-0">
            <CardHeader className="text-center flex flex-col items-center">
                {cardAction ? <CardAction>{cardAction}</CardAction> : null}
                <CardTitle className="flex flex-col items-center">
                    <Image src={BRAND_LOGO_URL} width={96} height={72} alt={BRAND_NAME} className="h-8 sm:h-10 md:h-16 w-auto select-none pointer-events-none" draggable="false" style={{ userSelect: 'none', WebkitUserSelect: 'none', MozUserSelect: 'none', msUserSelect: 'none' }} />
                </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4 items-center">
                {/* "Welcome" sits in the form's own layer (AuthFormFields), so a
                    state like "Check your inbox" takes its place at the same size. */}
                <AuthCardWelcomeContext.Provider value={true}>{children}</AuthCardWelcomeContext.Provider>
            </CardContent>
        </Card>
    )
}
