<?php

// Only the rules the forms use: registration, sign-in and founding a town.
return [
    'confirmed' => 'تأكيد :attribute غير مطابق.',
    'email' => 'اكتب :attribute صحيحًا.',
    'in' => 'القيمة المختارة في :attribute غير مقبولة.',
    'max' => ['string' => 'يجب ألا يزيد :attribute على :max حرفًا.'],
    'min' => ['string' => 'يجب ألا يقل :attribute عن :min أحرف.'],
    'required' => 'حقل :attribute مطلوب.',
    'string' => 'يجب أن يكون :attribute نصًا.',
    'unique' => ':attribute مستخدم من قبل.',

    'attributes' => [
        'name' => 'الاسم',
        'email' => 'البريد الإلكتروني',
        'password' => 'كلمة المرور',
        'mode' => 'النمط',
    ],
];
