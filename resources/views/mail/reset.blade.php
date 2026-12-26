<!DOCTYPE html>
<html lang="{{ app()->getLocale() }}" dir="{{ app()->isLocale('ar') ? 'rtl' : 'ltr' }}">
<body style="font-family: sans-serif; line-height: 1.7">
    <p>{{ __('Someone asked to reset the password of your Sultanate account.') }}</p>
    <p><a href="{{ $url }}">{{ __('Choose a new password') }}</a></p>
    <p>{{ __('The link works for :minutes minutes. If you did not ask for it, ignore this message.', ['minutes' => $minutes]) }}</p>
</body>
</html>
