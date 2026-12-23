package jp.tcmemo.app;

import android.os.Bundle;
import android.view.WindowManager;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); // 収録中に画面を消さない
        // 「戻る」: 開いている窓を閉じる -> 一覧へ -> アプリを裏に回す(終了はしない)
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                getBridge().eval("window.tcBack ? tcBack() : false", done -> {
                    if (!"true".equals(done)) moveTaskToBack(true);
                });
            }
        });
    }
}
